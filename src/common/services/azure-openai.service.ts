import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type AzureOpenAiConfig = {
  endpoint: string;
  apiKey: string;
  deployment: string;
  model: string;
  apiVersion: string;
};

type AzureChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

type AzureChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?:
        | string
        | Array<{
            type?: string;
            text?: string;
          }>;
    };
  }>;
  error?: {
    message?: string;
  };
};

@Injectable()
export class AzureOpenAiService {
  constructor(private readonly config: ConfigService) {}

  getRuntimeConfig(): AzureOpenAiConfig {
    return {
      endpoint:
        this.config.get<string>('ai.azureOpenAi.endpoint')?.trim() ?? '',
      apiKey: this.config.get<string>('ai.azureOpenAi.apiKey')?.trim() ?? '',
      deployment:
        this.config.get<string>('ai.azureOpenAi.deployment')?.trim() ?? '',
      model: this.config.get<string>('ai.azureOpenAi.model')?.trim() ?? '',
      apiVersion:
        this.config.get<string>('ai.azureOpenAi.apiVersion')?.trim() ??
        '2024-10-21',
    };
  }

  isConfigured(): boolean {
    const cfg = this.getRuntimeConfig();
    return Boolean(cfg.endpoint && cfg.apiKey && (cfg.deployment || cfg.model));
  }

  private resolveModel(cfg: AzureOpenAiConfig): string {
    return cfg.deployment || cfg.model;
  }

  private shouldTryLegacyFallback(
    status: number,
    errorMessage: string | undefined,
  ): boolean {
    if (status === 404) return true;
    const msg = (errorMessage ?? '').toLowerCase();
    return (
      msg.includes('api-version') ||
      msg.includes('deployment') ||
      msg.includes('resource not found') ||
      msg.includes('not found')
    );
  }

  private extractContent(
    payload: AzureChatCompletionResponse | null,
  ): string | null {
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) {
      return content.trim();
    }
    if (Array.isArray(content)) {
      const merged = content
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
      if (merged) return merged;
    }
    return null;
  }

  private formatError(
    response: Response,
    payload: AzureChatCompletionResponse | null,
  ): string {
    return (
      payload?.error?.message ||
      `Portal AI request failed (${response.status})`
    );
  }

  async chat(params: {
    messages: AzureChatMessage[];
    temperature?: number;
    maxTokens?: number;
  }): Promise<string> {
    const cfg = this.getRuntimeConfig();
    const model = this.resolveModel(cfg);
    if (!cfg.endpoint || !cfg.apiKey || !model) {
      throw new BadGatewayException(
        'Portal AI is not configured. An administrator must set AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, and AZURE_OPENAI_DEPLOYMENT (or AZURE_OPENAI_MODEL) in the backend environment.',
      );
    }

    const endpoint = cfg.endpoint.replace(/\/+$/, '');
    const requestBody = {
      messages: params.messages,
      temperature: params.temperature ?? 0.2,
      max_tokens: params.maxTokens ?? 900,
    };

    const v1Url = `${endpoint}/openai/v1/chat/completions`;
    let response = await fetch(v1Url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': cfg.apiKey,
      },
      body: JSON.stringify({
        model,
        ...requestBody,
      }),
    });

    let payload = (await response
      .json()
      .catch(() => null)) as AzureChatCompletionResponse | null;

    if (
      !response.ok &&
      this.shouldTryLegacyFallback(response.status, payload?.error?.message)
    ) {
      const legacyUrl =
        `${endpoint}/openai/deployments/${encodeURIComponent(model)}` +
        `/chat/completions?api-version=${encodeURIComponent(cfg.apiVersion)}`;
      response = await fetch(legacyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': cfg.apiKey,
        },
        body: JSON.stringify(requestBody),
      });
      payload = (await response
        .json()
        .catch(() => null)) as AzureChatCompletionResponse | null;
    }

    if (!response.ok) {
      throw new BadGatewayException(this.formatError(response, payload));
    }

    const content = this.extractContent(payload);
    if (content) return content;

    throw new BadGatewayException('Portal AI returned an empty response');
  }
}
