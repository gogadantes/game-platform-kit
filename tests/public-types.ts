import { createPlatform, LocalPlatform, type PlatformAdapter, type PlatformConfig } from 'game-platform-kit';
const config: PlatformConfig = {
  saveKey: 'demo.save', localSaveKey: 'demo.local.save', localLeaderboardKey: 'demo.local.scores',
  localPurchasesKey: 'demo.local.items', leaderboardName: 'demoScores',
};
async function consumer(): Promise<PlatformAdapter> {
  const adapter = await createPlatform('web', config);
  await adapter.saveData({ score: 7 });
  const saved = await adapter.loadData<{ score: number }>();
  if (saved) { const score: number = saved.score; void score; }
  return adapter;
}
const simulator: PlatformAdapter = new LocalPlatform(config, { simulateMonetization: true });
void simulator;
void consumer;
