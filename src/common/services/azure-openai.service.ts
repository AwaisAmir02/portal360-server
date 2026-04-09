import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type AzureOpenAiConfig = {
  endpoint: string;
  apiKey: string;
  deployment: string;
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
    };
  }

  isConfigured(): boolean {
    const cfg = this.getRuntimeConfig();
    return Boolean(cfg.endpoint && cfg.apiKey && cfg.deployment);
  }

  async chat(params: {
    messages: AzureChatMessage[];
    temperature?: number;
    maxTokens?: number;
  }): Promise<string> {
    const cfg = this.getRuntimeConfig();
    if (!cfg.endpoint || !cfg.apiKey || !cfg.deployment) {
      throw new BadGatewayException(
        'Azure OpenAI is not configured. Set AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, and AZURE_OPENAI_DEPLOYMENT.',
      );
    }

    const url = `${cfg.endpoint.replace(/\/+$/, '')}/openai/v1/chat/completions`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': cfg.apiKey,
      },
      body: JSON.stringify({
        model: cfg.deployment,
        messages: params.messages,
        temperature: params.temperature ?? 0.2,
        max_tokens: params.maxTokens ?? 900,
      }),
    });

    const payload = (await response
      .json()
      .catch(() => null)) as AzureChatCompletionResponse | null;

    if (!response.ok) {
      throw new BadGatewayException(
        payload?.error?.message ||
          `Azure OpenAI request failed (${response.status})`,
      );
    }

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

    throw new BadGatewayException('Azure OpenAI returned an empty response');
  }
}
