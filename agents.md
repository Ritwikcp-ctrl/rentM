Goal
Build and verify the Tier 1 MVP of rentM inside this repository: a marketplace where providers lend disk space and CPU/RAM slices for batch jobs. Ship the disk-slice flow first, then the CPU/RAM batch job flow. Do not implement GPU rental, interactive sessions, streaming, or crypto payments — those are explicitly out of scope.

Scope and inputs
- Start by inspecting the existing control plane, worker agent, and marketplace frontend in this repo. Report what already exists before writing code.
- Disk slices: provider agent creates a loopback file (`fallocate`), formats ext4, mounts it, enforces quota, and exposes it to the consumer over the WireGuard tunnel as SFTP or an S3-compatible endpoint (MinIO). No container isolation needed for this step.
- CPU/RAM batch jobs: provider agent uses cgroup v2 (`memory.max`, `cpu.max`, `pids.max`, `io.max`) inside a gVisor (`runsc`) container. Job = OCI image + argv + resource spec + timeout + input/output artifact URIs.
- Job lifecycle: consumer submits job → control plane dispatches to a matched provider → provider pulls inputs, runs job, pushes outputs, sends heartbeat every 10–15s → control plane marks degraded after 3 missed heartbeats and re-dispatches if needed.
- Payments: prepaid credits with escrow release on verified completion. Use a standard provider (Stripe/Razorpay), not crypto. Implement only the minimal ledger needed to validate the flow.

Constraints
- Follow AGENTS.md strictly. Do not add new dependencies unless you first update AGENTS.md with justification.
- Provider must always dial out to the control plane over WireGuard. Never require inbound ports on the provider.
- Egress policy for jobs: deny by default; allowlist per job type. This is the primary defense against abuse of provider machines.
- Do not build a custom job DSL. The job format is OCI image + argv + resource spec + timeout + artifact URIs.
- For result integrity: implement redundant execution for deterministic jobs (run twice on two providers, compare output hashes) before adding anything more complex.
- Keep the database at SQLite until there is more than one control-plane instance.

Verification
- Disk slice: provider lists 10 GB, consumer uploads and downloads a 1 GB file, quota is enforced (uploading beyond the quota fails), and the file is readable only by the consumer.
- CPU/RAM job: submit a deterministic container job, verify cgroup limits are respected (memory.max and cpu.max enforced), job completes within timeout, artifacts are retrievable, and gVisor is actually the runtime (not plain runc).
- Heartbeat: kill the provider agent mid-job, confirm the control plane marks it degraded after 3 missed heartbeats and does not hang the job indefinitely.
- Egress: submit a job that tries to reach a non-allowlisted external host, confirm it is blocked.
- Run the test suite and report exact pass/fail counts. Do not claim done without test output.

Start with a written plan for the disk-slice flow only. Wait for my approval before implementing the CPU/RAM batch job flow.