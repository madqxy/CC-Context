// Stand-in for the types the engine writes to .claude-plugin/types/ on first
// load. Only the fallback in scripts/typecheck.mjs uses it, so a typo in an
// engine member ("$.session.usages") is still an error on a fresh checkout.
//
// Shapes follow what the mods API docs describe and what the live probe saw on
// 2.1.327. Fields are optional on purpose: older builds leave some out, and the
// mod is written to cope. When the engine's own declarations exist they win —
// this file is not included then.

declare module "claude-code" {
  export interface UsageContext {
    window?: number;
    tokens?: number;
    percent?: number;
    breakdown?: unknown;
  }

  export interface UsageReading {
    startedAt?: number;
    context?: UsageContext;
    cost?: { usd?: number };
    rateLimits?: Array<{ kind?: string; percentUsed?: number; resetsAt?: string }>;
  }

  export interface AgentListEntry {
    id?: string;
    name?: string;
    label?: string;
    type?: string;
    kind?: string;
    status?: string;
    taskStatus?: string;
    description?: string;
    parentId?: string;
    spawnedBy?: string;
    [key: string]: unknown;
  }

  export interface AgentLimits {
    concurrent?: number;
    depth?: number;
    isBackgroundEnabled?: boolean;
  }

  export interface SessionMessage {
    role?: string;
    text?: string;
    toolUses?: unknown[];
    [key: string]: unknown;
  }

  export interface CommandDefinition {
    name: string;
    description?: string;
    argumentHint?: string;
    immediate?: boolean;
    [key: string]: unknown;
  }

  export interface EngineInterface {
    command: {
      register(definition: CommandDefinition): Promise<unknown>;
    };
    session: {
      usage(options?: { breakdown?: "summary" | "full"; columns?: number }): Promise<UsageReading>;
      messages(): Promise<SessionMessage[]>;
    };
    agent: {
      list(): Promise<AgentListEntry[]>;
      limits(): Promise<AgentLimits>;
    };
    fs: {
      read(path: string): Promise<string>;
      write(path: string, text: string): Promise<void>;
    };
    ui: {
      resolve(event: unknown): { Box: (props: any) => any; Text: (props: any) => any };
      open(pane: unknown): Promise<{ isPlaced?: boolean; reason?: string } | undefined>;
      close(pane: unknown): Promise<unknown>;
      invalidate(...names: string[]): void;
    };
  }

  export type Hook = ($: EngineInterface, event: any, next: any) => unknown;

  export interface On {
    (name: string, handler: Hook): unknown;
    (name: string, matcher: Record<string, unknown>, handler: Hook): unknown;
  }
}