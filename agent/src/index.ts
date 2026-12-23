import { loadAgentConfig } from './config.js';
import { WorkerAgent } from './worker.js';

export { WorkerAgent } from './worker.js';
export { loadAgentConfig } from './config.js';
export { executeJobCommand } from './executor.js';
export {
  applyCgroupV2ControlFiles,
  buildCgroupV2Limits,
  buildDockerRunscArgs,
  buildEgressPolicyPlan,
  computeDeterministicOutputSha256,
  DockerGvisorRunner,
  executeBatchContainerJob,
  isEgressHostPermitted,
  type BatchExecutionResult,
  type BatchJobRequest,
  type CgroupV2Limits,
  type ContainerCommandRunner,
  type EgressPolicyPlan,
} from './container-executor.js';
export { collectHardwareSpec, collectHostMetadata, probeGvisorRuntime } from './hardware.js';
export {
  DiskSliceManager,
  LinuxDiskSliceDriver,
  probeWireGuardInterface,
  type DiskSliceSystemDriver,
  type ProvisionedDiskSlice,
} from './disk-slice.js';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const config = loadAgentConfig(argv);
  const agent = new WorkerAgent(config);

  if (argv.includes('--once')) {
    await agent.heartbeatOnce();
    await agent.syncDiskSlicesOnce();
    const jobId = await agent.pollAndExecuteOnce();
    console.log(jobId ? `Processed job ${jobId}` : 'No queued jobs available');
    return;
  }

  await agent.start();

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, stopping @compute/agent...`);
    void agent.stop().finally(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// Run CLI only when executed directly
const entryUrl = new URL(`file://${process.argv[1] ?? ''}`).href;
if (import.meta.url === entryUrl) {
  main().catch((err) => {
    console.error('Fatal agent error:', err);
    process.exit(1);
  });
}
