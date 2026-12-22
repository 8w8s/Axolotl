import { ConfigError } from "../core/config.js";
import type { AxolotlConfig, EngineAdapter } from "../core/types.js";

export class ConfiguredProxyAdapter implements EngineAdapter {
  readonly name = "configured-proxy";

  constructor(private readonly proxyUrl: string) {}

  async start(): Promise<{ proxyUrl: string; version?: string }> {
    return { proxyUrl: this.proxyUrl };
  }

  async stop(): Promise<void> {}
}

export interface RunningAdapters {
  config: AxolotlConfig;
  stop(): Promise<void>;
}

export async function startConfiguredAdapters(config: AxolotlConfig): Promise<RunningAdapters> {
  const running: EngineAdapter[] = [];
  const targets = await Promise.all(config.targets.map(async (target) => {
    if (!target.adapter) return target;
    if (target.adapter !== "configured-proxy") {
      throw new ConfigError(`Unknown engine adapter: ${target.adapter}`);
    }
    if (!target.proxyUrl) throw new ConfigError(`Adapter ${target.adapter} requires proxyUrl`);
    const adapter: EngineAdapter = new ConfiguredProxyAdapter(target.proxyUrl);
    await adapter.install?.();
    const started = await adapter.start();
    running.push(adapter);
    return { ...target, proxyUrl: started.proxyUrl, engineVersion: started.version ?? target.engineVersion };
  }));
  return {
    config: { ...config, targets },
    stop: async () => {
      await Promise.all(running.reverse().map((adapter) => adapter.stop()));
    }
  };
}
