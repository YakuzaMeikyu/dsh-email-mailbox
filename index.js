import { errorDetail } from './lib/errors.js';
import { parsePluginConfig } from './lib/config.js';
import { createEmailKind, watchEmailSource } from './lib/source.js';
import { createMailTools } from './lib/tools.js';

export const name = 'dsh-email-mailbox';
export const inject = ['tools'];

export function apply(ctx, config) {
  const pluginConfig = parsePluginConfig(config);
  for (const tool of createMailTools(pluginConfig)) {
    ctx.tools.register(tool);
  }
  ctx.inject(['orchestrator'], (child) => {
    const kind = createEmailKind(pluginConfig);
    child.effect(() => child.orchestrator.sources.register(kind), 'dsh-email-mailbox: source kind');
    child.effect(() => {
      const source = child.orchestrator.context(kind);
      const controller = new AbortController();
      const running = watchEmailSource({ source, pluginConfig, signal: controller.signal }).catch((error) => {
        try {
          source.report(kind.health[0], { state: 'error', detail: errorDetail(error) });
        } catch {
        }
      });
      return async () => {
        controller.abort();
        await running;
      };
    }, 'dsh-email-mailbox: watcher');
  });
}
