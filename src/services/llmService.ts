import { getLLMSettings } from '../lib/llmUtils';
import { PROVIDERS, ProviderKey } from '../data/models';
import { createLogger } from '../utils/logger';
import { ChatMessage } from '../types/llm';
import i18n from '../i18n';
import { notifyAIConfigurationRequired } from '../utils/aiEvents';
import { HostPermissionDeniedError, requireHostPermission } from '../utils/extensionPermissions';

const logger = createLogger('[LLM Service]');
const SUPPORTED_PROMPT_API_OUTPUT_LANGUAGES = ['en', 'es', 'ja'] as const;
type PromptApiOutputLanguage = typeof SUPPORTED_PROMPT_API_OUTPUT_LANGUAGES[number];

// Streaming requests get headers quickly; non-streaming bodies arrive only after
// the model finishes generating, so they need a much larger budget.
const DEFAULT_STREAM_REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_NON_STREAM_REQUEST_TIMEOUT_MS = 300_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1_000;
const MAX_ERROR_DETAIL_LENGTH = 200;
const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

type SendMessageCallbacks = {
    onUpdate: (chunk: string) => void;
    onFinish: (fullText?: string) => void; // Can receive the full text in non-stream mode
    onError: (error: Error) => void;
};

type SendMessageOptions = {
    stream?: boolean;
    /** Max wait for the HTTP response: headers in stream mode, the full body otherwise. */
    requestTimeoutMs?: number;
    /** Max silence between stream chunks before the request is aborted. */
    streamIdleTimeoutMs?: number;
    /** Extra attempts after the first failure, for retryable errors only. */
    maxRetries?: number;
};

export type LLMServiceErrorCode =
    | 'configurationRequired'
    | 'promptApiUnavailable'
    | 'geminiUnavailable'
    | 'apiRequestFailed'
    | 'streamUnavailable'
    | 'invalidResponse'
    | 'networkError'
    | 'timeout'
    | 'hostPermissionDenied'
    | 'unknownError';

export class LLMServiceError extends Error {
    code: LLMServiceErrorCode;
    status?: number;
    detail?: string;

    constructor(code: LLMServiceErrorCode, options: { status?: number; detail?: string } = {}) {
        const messageKey = code === 'apiRequestFailed' && options.detail
            ? 'llmService.errors.apiRequestFailedWithDetail'
            : `llmService.errors.${code}`;
        super(i18n.t(messageKey, options));
        this.name = 'LLMServiceError';
        this.code = code;
        this.status = options.status;
        this.detail = options.detail;
    }
}

const hasCloudLLMConfiguration = (settings: ReturnType<typeof getLLMSettings>): boolean => {
    const selectedModel = settings.selectedModel === 'custom'
        ? settings.customModel?.trim()
        : settings.selectedModel.trim();
    const hasEndpoint = settings.selectedProvider === 'custom'
        ? Boolean(settings.customApiUrl?.trim())
        : Boolean(PROVIDERS[settings.selectedProvider as ProviderKey]);

    return Boolean(
        settings.selectedProvider &&
        settings.apiKey.trim() &&
        selectedModel &&
        hasEndpoint
    );
};

const hasAvailableGeminiNano = async (settings: ReturnType<typeof getLLMSettings>): Promise<boolean> => {
    if (!settings.prioritizeGeminiNano) return false;
    if (typeof LanguageModel === 'undefined' || typeof LanguageModel.availability !== 'function') return false;

    try {
        return await LanguageModel.availability(getPromptApiSessionOptions()) === 'available';
    } catch {
        return false;
    }
};

export const hasAvailableAIConfiguration = async (
    settings: ReturnType<typeof getLLMSettings> = getLLMSettings(),
): Promise<boolean> => {
    if (hasCloudLLMConfiguration(settings)) return true;
    return hasAvailableGeminiNano(settings);
};

export interface SseChunkParseResult {
    contents: string[];
    invalidPayloads: string[];
    done: boolean;
    buffer: string;
}

const getDeltaContent = (value: unknown): string | null => {
    if (!value || typeof value !== 'object') return null;
    const choices = (value as { choices?: unknown }).choices;
    if (!Array.isArray(choices)) return null;
    const firstChoice = choices[0];
    if (!firstChoice || typeof firstChoice !== 'object') return null;
    const delta = (firstChoice as { delta?: unknown }).delta;
    if (!delta || typeof delta !== 'object') return null;
    const content = (delta as { content?: unknown }).content;
    return typeof content === 'string' ? content : null;
};

export const parseSseChunk = (
    chunk: string,
    previousBuffer = '',
    flush = false
): SseChunkParseResult => {
    const combined = previousBuffer + chunk;
    const lines = combined.split(/\r?\n/);
    const hasTrailingNewline = /\r?\n$/.test(combined);
    const buffer = flush || hasTrailingNewline ? '' : (lines.pop() ?? '');
    const completeLines = lines;
    const contents: string[] = [];
    const invalidPayloads: string[] = [];
    let done = false;

    for (const rawLine of completeLines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;

        const dataStr = line.slice(5).trim();
        if (!dataStr) continue;
        if (dataStr === '[DONE]') {
            done = true;
            continue;
        }

        try {
            const content = getDeltaContent(JSON.parse(dataStr));
            if (content) {
                contents.push(content);
            }
        } catch {
            invalidPayloads.push(dataStr);
        }
    }

    return { contents, invalidPayloads, done, buffer };
};

const getPromptApiSessionOptions = (): LanguageModelCreateOptions => {
    const currentLanguage = i18n.language.split('-')[0].toLowerCase();
    const outputLanguage = SUPPORTED_PROMPT_API_OUTPUT_LANGUAGES.includes(
        currentLanguage as PromptApiOutputLanguage
    )
        ? currentLanguage
        : 'en';

    // Chrome Prompt API currently accepts en/es/ja output declarations only.
    return {
        expectedOutputs: [{ type: 'text', languages: [outputLanguage] }],
    };
};

const getSafeSettingsForLog = (settings: ReturnType<typeof getLLMSettings>) => ({
    ...settings,
    apiKey: settings.apiKey ? '[redacted]' : '',
    providers: Object.fromEntries(
        Object.entries(settings.providers || {}).map(([providerId, provider]) => [
            providerId,
            {
                ...provider,
                apiKey: provider.apiKey ? '[redacted]' : '',
            },
        ])
    ),
});

// Only surface the structured error message from OpenAI-compatible JSON bodies;
// raw text bodies may contain stack traces or HTML and must never reach the UI.
const extractErrorDetail = (rawBody: string): string | undefined => {
    if (!rawBody) return undefined;

    try {
        const parsed: unknown = JSON.parse(rawBody);
        if (!parsed || typeof parsed !== 'object') return undefined;
        const errorField = (parsed as { error?: unknown }).error;
        const candidates: unknown[] = [
            errorField && typeof errorField === 'object'
                ? (errorField as { message?: unknown }).message
                : undefined,
            typeof errorField === 'string' ? errorField : undefined,
            (parsed as { message?: unknown }).message,
        ];
        const detail = candidates.find(
            (value): value is string => typeof value === 'string' && value.trim().length > 0
        );
        return detail ? detail.trim().slice(0, MAX_ERROR_DETAIL_LENGTH) : undefined;
    } catch {
        return undefined;
    }
};

const isAbortError = (error: unknown): boolean =>
    typeof error === 'object'
    && error !== null
    && (error as { name?: unknown }).name === 'AbortError';

const createAbortError = (): Error => new DOMException('The request was aborted.', 'AbortError');

const isRetryableError = (error: LLMServiceError): boolean => {
    if (error.code === 'networkError' || error.code === 'timeout') return true;
    return error.code === 'apiRequestFailed'
        && error.status !== undefined
        && RETRYABLE_STATUS_CODES.has(error.status);
};

const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(createAbortError());
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(createAbortError());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });

type AttemptContext = {
    signal: AbortSignal;
    /** Re-arms the inactivity watchdog; the request aborts after `nextTimeoutMs` of silence. */
    markActivity: (nextTimeoutMs: number) => void;
    clearWatchdog: () => void;
    didTimeOut: () => boolean;
    dispose: () => void;
};

const createAttemptContext = (
    abortSignal: AbortSignal | undefined,
    initialTimeoutMs: number
): AttemptContext => {
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onCallerAbort = () => controller.abort();
    if (abortSignal?.aborted) {
        controller.abort();
    } else {
        abortSignal?.addEventListener('abort', onCallerAbort, { once: true });
    }

    const clearWatchdog = () => {
        if (timer === undefined) return;
        clearTimeout(timer);
        timer = undefined;
    };
    const markActivity = (nextTimeoutMs: number) => {
        clearWatchdog();
        timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, nextTimeoutMs);
    };
    markActivity(initialTimeoutMs);

    return {
        signal: controller.signal,
        markActivity,
        clearWatchdog,
        didTimeOut: () => timedOut,
        dispose: () => {
            clearWatchdog();
            abortSignal?.removeEventListener('abort', onCallerAbort);
        },
    };
};

const toLLMServiceError = (error: unknown): LLMServiceError => {
    if (error instanceof LLMServiceError) return error;
    if (error instanceof HostPermissionDeniedError) {
        return new LLMServiceError('hostPermissionDenied');
    }
    if (error instanceof TypeError && error.message.toLowerCase().includes('fetch')) {
        return new LLMServiceError('networkError');
    }
    return new LLMServiceError('unknownError');
};

async function tryGeminiNano(
    messages: ChatMessage[],
    callbacks: SendMessageCallbacks,
    abortSignal: AbortSignal | undefined,
    options: SendMessageOptions
) {
    if (typeof LanguageModel === 'undefined' || typeof LanguageModel.availability !== 'function') {
        throw new LLMServiceError('promptApiUnavailable');
    }
    const promptApiOptions = getPromptApiSessionOptions();
    const availability = await LanguageModel.availability(promptApiOptions);
    if (availability !== 'available') {
        throw new LLMServiceError('geminiUnavailable');
    }

    logger.info('[GeminiNano] Using Gemini Nano (Prompt API).');
    logger.debug('[GeminiNano] Input message count:', messages.length);

    const session = await LanguageModel.create(promptApiOptions);

    try {
        if (options.stream ?? true) {
            const stream = session.promptStreaming(messages, { signal: abortSignal });
            for await (const chunk of stream) {
                callbacks.onUpdate(chunk);
            }
            logger.info('[GeminiNano][Stream] finished');
            callbacks.onFinish();
        } else {
            const result = await session.prompt(messages, { signal: abortSignal });
            logger.info('[GeminiNano][NonStream] result received', { length: result.length });
            callbacks.onFinish(result);
        }
    } finally {
        session.destroy();
    }
}

type CloudRequestState = {
    contentDelivered: boolean;
};

async function executeCloudRequest(
    baseUrl: string,
    apiKey: string,
    requestBody: { model: string; messages: ChatMessage[]; stream: boolean },
    callbacks: SendMessageCallbacks,
    options: SendMessageOptions,
    abortSignal: AbortSignal | undefined,
    state: CloudRequestState
): Promise<void> {
    const stream = requestBody.stream;
    const requestTimeoutMs = options.requestTimeoutMs
        ?? (stream ? DEFAULT_STREAM_REQUEST_TIMEOUT_MS : DEFAULT_NON_STREAM_REQUEST_TIMEOUT_MS);
    const idleTimeoutMs = options.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS;
    const attempt = createAttemptContext(abortSignal, requestTimeoutMs);

    try {
        const response = await fetch(baseUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
            },
            body: JSON.stringify(requestBody),
            signal: attempt.signal,
        });

        if (!response.ok) {
            const rawBody = await response.text().catch(() => '');
            logger.warn('[Cloud] Request failed', { status: response.status, bodyLength: rawBody.length });
            throw new LLMServiceError('apiRequestFailed', {
                status: response.status,
                detail: extractErrorDetail(rawBody),
            });
        }

        if (!stream) {
            const data = await response.json();
            attempt.clearWatchdog();
            const content = data?.choices?.[0]?.message?.content;
            if (typeof content !== 'string') {
                throw new LLMServiceError('invalidResponse');
            }
            logger.info('[Cloud][NonStream] content received', { length: content.length });
            state.contentDelivered = true;
            callbacks.onFinish(content);
            return;
        }

        if (!response.body) {
            throw new LLMServiceError('streamUnavailable');
        }

        attempt.markActivity(idleTimeoutMs);
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let streamBuffer = '';

        const applyParsedStreamChunk = (parsed: SseChunkParseResult): boolean => {
            streamBuffer = parsed.buffer;
            if (parsed.invalidPayloads.length > 0) {
                logger.error('Error parsing stream data chunk', { count: parsed.invalidPayloads.length });
            }
            for (const content of parsed.contents) {
                logger.debug('[Cloud][Stream] content chunk received', { length: content.length });
                state.contentDelivered = true;
                callbacks.onUpdate(content);
            }
            if (parsed.done) {
                logger.info('Stream finished (DONE marker).');
                attempt.clearWatchdog();
                callbacks.onFinish();
                return true;
            }
            return false;
        };

        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                const parsed = parseSseChunk('', streamBuffer, true);
                if (applyParsedStreamChunk(parsed)) {
                    return;
                }
                logger.info('Stream finished.');
                attempt.clearWatchdog();
                callbacks.onFinish();
                return;
            }

            attempt.markActivity(idleTimeoutMs);
            const chunk = decoder.decode(value, { stream: true });
            logger.debug('[Cloud][Stream] chunk received', { length: chunk.length });
            const parsed = parseSseChunk(chunk, streamBuffer);
            if (applyParsedStreamChunk(parsed)) {
                return;
            }
        }
    } catch (error) {
        if (isAbortError(error) && attempt.didTimeOut()) {
            throw new LLMServiceError('timeout');
        }
        throw error;
    } finally {
        attempt.dispose();
    }
}

/**
 * 向 LLM 发送消息并获取流式响应
 * @param messages 聊天消息列表
 * @param callbacks 事件回调函数
 * @param abortSignal AbortSignal to abort the request
 */
export async function sendMessage(
  messages: ChatMessage[],
  callbacks: SendMessageCallbacks,
  abortSignal?: AbortSignal,
  options: SendMessageOptions = { stream: true }
) {
  const settings = getLLMSettings();
  logger.info('Sending message with settings:', getSafeSettingsForLog(settings));

  if (!await hasAvailableAIConfiguration(settings)) {
      const error = new LLMServiceError('configurationRequired');
      logger.warn('AI request blocked because no usable provider or Gemini Nano configuration is available.');
      notifyAIConfigurationRequired();
      callbacks.onError(error);
      return;
  }

  if (settings.prioritizeGeminiNano) {
      try {
          logger.info('Prioritizing Gemini Nano. Will attempt Prompt API first.');
          await tryGeminiNano(messages, callbacks, abortSignal, options);
          return; // Gemini Nano succeeded, so we're done.
      } catch (error) {
          logger.warn('Gemini Nano failed, falling back to configured LLM.', toLLMServiceError(error).code);
          // Fall through to the cloud LLM logic below.
      }
  }

  if (!settings.selectedProvider || !settings.apiKey) {
    const error = new LLMServiceError('configurationRequired');
    logger.error('Error:', error);
    notifyAIConfigurationRequired();
    return callbacks.onError(error);
  }

  let baseUrl = '';
  let model = '';

  // 获取 baseUrl 和 model
  if (settings.selectedProvider === 'custom') {
    baseUrl = settings.customApiUrl || '';
    model = settings.selectedModel === 'custom' ? (settings.customModel || '') : settings.selectedModel;
  } else {
    const provider = PROVIDERS[settings.selectedProvider as ProviderKey];
    if (!provider) {
      return callbacks.onError(new Error(i18n.t('llmService.providerNotFound', { provider: settings.selectedProvider })));
    }
    baseUrl = provider.baseUrl;
    model = settings.selectedModel === 'custom' ? (settings.customModel || '') : settings.selectedModel;
  }

  if (!baseUrl) {
    return callbacks.onError(new Error(i18n.t('llmService.noApiUrl')));
  }

  if (!model) {
    return callbacks.onError(new Error(i18n.t('llmService.noModelSelected')));
  }

  const requestBody = {
    model: model,
    messages: messages,
    stream: options.stream ?? true,
  };

  logger.info('[Cloud] Using provider:', settings.selectedProvider, 'baseUrl:', baseUrl, 'model:', model);
  logger.debug('[Cloud] Request summary:', {
    messageCount: messages.length,
    stream: requestBody.stream,
  });

  try {
    await requireHostPermission(baseUrl);
  } catch (error) {
    const normalizedError = toLLMServiceError(error);
    logger.error('Host permission check failed:', normalizedError.code);
    callbacks.onError(normalizedError);
    return;
  }

  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const state: CloudRequestState = { contentDelivered: false };

  for (let attemptIndex = 0; ; attemptIndex++) {
    try {
      await executeCloudRequest(baseUrl, settings.apiKey, requestBody, callbacks, options, abortSignal, state);
      return;
    } catch (error) {
      if (isAbortError(error)) {
        logger.info('Request aborted by user.');
        // Don't call onError for user-initiated aborts; settle in-flight streams.
        if (state.contentDelivered) {
            callbacks.onFinish();
        }
        return;
      }

      const normalizedError = toLLMServiceError(error);
      // Never retry once content reached the caller: a rerun would duplicate output.
      const canRetry = attemptIndex < maxRetries
        && !state.contentDelivered
        && isRetryableError(normalizedError);

      if (!canRetry) {
        logger.error('Cloud request failed:', normalizedError.code);
        callbacks.onError(normalizedError);
        return;
      }

      const backoffMs = RETRY_BASE_DELAY_MS * 2 ** attemptIndex;
      logger.warn('[Cloud] Retryable failure, backing off.', {
        code: normalizedError.code,
        status: normalizedError.status,
        attempt: attemptIndex + 1,
        maxRetries,
        backoffMs,
      });

      try {
        await delay(backoffMs, abortSignal);
      } catch {
        logger.info('Retry wait aborted by user.');
        return;
      }
    }
  }
}
