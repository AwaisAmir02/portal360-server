import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import type { ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';
import { PrismaService } from '../../prisma/prisma.service';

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

export type AiUsageContext = {
  clientId?: string | null;
  userId?: string | null;
  moduleKey: string;
};

/** Accepts Azure host root or …/openai/v1[/chat/completions] — yields OpenAI-compat base `{scheme}://{host}/openai/v1`. */
export function normalizeAzureOpenAiBaseUrl(raw: string): string {
  const input = raw.trim().replace(/\s+/g, '');
  if (!input) return '';

  let s = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  s = s.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(s)) {
    s = s.replace(/\/chat\/completions$/i, '');
  }

  try {
    const u = new URL(s.endsWith('/') ? s.slice(0, -1) : s);
    const pathLc = u.pathname.replace(/\/+$/, '').toLowerCase();
    if (!/\/openai\/v\d+$/.test(pathLc)) {
      u.pathname = '/openai/v1';
    }
    return u.toString().replace(/\/+$/, '');
  } catch {
    const hostMatch = /^https?:\/\/([^/\s]+)/i.exec(s);
    const host = hostMatch?.[1] ?? '';
    return host ? `https://${host}/openai/v1` : '';
  }
}

@Injectable()
export class AzureOpenAiService {
  private readonly logger = new Logger(AzureOpenAiService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  getRuntimeConfig(): AzureOpenAiConfig {
    return {
      endpoint: normalizeAzureOpenAiBaseUrl(
        this.config.get<string>('ai.azureOpenAi.endpoint')?.trim() ?? '',
      ),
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
    return (cfg.deployment || cfg.model || '').trim();
  }

  private extractText(completion: {
    choices: Array<{ message?: { content?: string | null } }>;
  }): string {
    return typeof completion.choices[0]?.message?.content === 'string'
      ? completion.choices[0]!.message!.content!.trim()
      : '';
  }

  private extractUsage(completion: {
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  }) {
    const u = completion.usage;
    const promptTokens = u?.prompt_tokens ?? 0;
    const completionTokens = u?.completion_tokens ?? 0;
    const totalTokens =
      u?.total_tokens ?? promptTokens + completionTokens;
    return { promptTokens, completionTokens, totalTokens };
  }

  private logUsage(
    deployment: string,
    usage: { promptTokens: number; completionTokens: number; totalTokens: number },
    usageContext?: AiUsageContext,
  ): void {
    if (!usageContext?.moduleKey?.trim()) return;
  void this.prisma.aiUsageEvent
      .create({
        data: {
          clientId: usageContext.clientId?.trim() || null,
          userId: usageContext.userId?.trim() || null,
          moduleKey: usageContext.moduleKey.trim(),
          model: deployment || null,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
        },
      })
      .catch((err: unknown) => {
        this.logger.warn(
          `Failed to persist AI usage (${usageContext.moduleKey}): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
  }

  async chat(params: {
    messages: AzureChatMessage[];
    temperature?: number;
    maxTokens?: number;
    usageContext?: AiUsageContext;
  }): Promise<string> {
    const cfg = this.getRuntimeConfig();
    const deployment = this.resolveModel(cfg);
    if (!cfg.endpoint || !cfg.apiKey || !deployment) {
      throw new BadGatewayException(
        'Portal AI is not configured yet. Ask your workspace admin to add the AI configuration to the backend environment.',
      );
    }

    const client = new OpenAI({
      apiKey: cfg.apiKey,
      baseURL: cfg.endpoint,
    });

    const messages = [...params.messages] as ChatCompletionCreateParamsNonStreaming['messages'];

    const max = params.maxTokens ?? 900;
    const temp = params.temperature ?? 0.2;
    /** Newer Azure deployments (e.g. gpt-5.x) often expect `max_completion_tokens` instead of `max_tokens`. */
    const preferCompletionTokens = /^gpt-5|^o\d|^o1/i.test(deployment);

    let text = '';
    let lastCompletion: {
      choices: Array<{ message?: { content?: string | null } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
      };
    } | null = null;

    try {
      if (preferCompletionTokens) {
        const completion = await client.chat.completions.create({
          model: deployment,
          messages,
          max_completion_tokens: max,
          ...(temp > 0 ? { temperature: temp } : {}),
        } as ChatCompletionCreateParamsNonStreaming);
        lastCompletion = completion;
        text = this.extractText(completion);
      } else {
        const completion = await client.chat.completions.create({
          model: deployment,
          messages,
          temperature: temp,
          max_tokens: max,
        });
        lastCompletion = completion;
        text = this.extractText(completion);
      }
    } catch (firstErr) {
      try {
        const completion = await client.chat.completions.create({
          model: deployment,
          messages,
          temperature: temp,
          max_completion_tokens: max,
        } as ChatCompletionCreateParamsNonStreaming);
        lastCompletion = completion;
        text = this.extractText(completion);
      } catch {
        throw firstErr;
      }
    }

    if (!text) {
      try {
        const completion = await client.chat.completions.create({
          model: deployment,
          messages,
          temperature: temp,
          max_tokens: max,
        });
        lastCompletion = completion;
        text = this.extractText(completion);
      } catch {
        // fall through
      }
    }

    if (!text?.length) {
      throw new BadGatewayException('Portal AI returned an empty response');
    }

    if (lastCompletion) {
      this.logUsage(
        deployment,
        this.extractUsage(lastCompletion),
        params.usageContext,
      );
    }

    return text;
  }
}
