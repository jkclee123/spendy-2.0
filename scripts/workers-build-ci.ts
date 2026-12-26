import { execFileSync } from "node:child_process";

const repo = "jkclee123/spendy-2.0";
const github = `https://api.github.com/repos/${repo}`;
const main = "main";
const mainRef = `refs/heads/${main}`;

// The public REST ref can be cached even after CI passes on the new commit.
function readMainRef() {
  return execFileSync(
    "git",
    ["ls-remote", "--exit-code", `https://github.com/${repo}.git`, mainRef],
    { encoding: "utf8", timeout: 15_000 }
  ).trim();
}

export function requireWorkersBuild(env: NodeJS.ProcessEnv) {
  if (env.WORKERS_CI !== "1" || env.WORKERS_CI_BRANCH !== main) {
    throw new Error("Production deployment requires a Workers Builds build on main");
  }
  const sha = env.WORKERS_CI_COMMIT_SHA;
  if (!sha || !/^[a-f0-9]{40}$/.test(sha)) {
    throw new Error("Workers Builds must provide a full WORKERS_CI_COMMIT_SHA");
  }
  return sha;
}

type WorkflowRun = {
  id: number;
  run_number: number;
  run_attempt: number;
  head_branch: string;
  head_sha: string;
  event: string;
  status: string;
  conclusion: string | null;
};

export function createCiGate(
  sha: string,
  {
    request = fetch,
    readRef = readMainRef,
    timeoutMs = 15 * 60_000,
    pollIntervalMs = 20_000,
  }: {
    request?: (url: string, init: RequestInit) => Promise<Response>;
    readRef?: () => string;
    timeoutMs?: number;
    pollIntervalMs?: number;
  } = {}
) {
  async function get<T>(path: string, remainingMs = 10_000) {
    const response = await request(`${github}${path}`, {
      headers: { Accept: "application/vnd.github+json", "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(Math.min(10_000, Math.ceil(remainingMs))),
    });
    if (!response.ok) throw new Error(`GitHub API failed with HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  function assertCurrentHead() {
    if (readRef() !== `${sha}\t${mainRef}`) {
      throw new Error(`Workers Builds commit ${sha} is no longer the head of main`);
    }
  }

  async function waitForSuccess() {
    const deadline = performance.now() + timeoutMs;
    const remaining = () => {
      const ms = deadline - performance.now();
      if (ms <= 0) throw new Error(`Timed out waiting for ci.yml on main at ${sha}`);
      return ms;
    };
    const query = new URLSearchParams({ branch: main, head_sha: sha, per_page: "100" });
    for (;;) {
      const { workflow_runs } = await get<{ workflow_runs: WorkflowRun[] }>(
        `/actions/workflows/ci.yml/runs?${query}`,
        remaining()
      );
      const run = workflow_runs
        .filter(
          (run) =>
            run.head_branch === main &&
            run.head_sha === sha &&
            (run.event === "push" || run.event === "workflow_dispatch")
        )
        .sort((a, b) => b.run_number - a.run_number)[0];
      if (run?.status === "completed") {
        if (run.conclusion !== "success") {
          throw new Error(`ci.yml completed with conclusion ${run.conclusion} for ${sha}`);
        }
        // A dispatch with a mismatched expected_sha can skip the verification job.
        const { jobs } = await get<{ jobs: { name: string; conclusion: string }[] }>(
          `/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
          remaining()
        );
        if (!jobs.some((job) => job.name === "verify" && job.conclusion === "success")) {
          throw new Error(`ci.yml did not complete the verify job successfully for ${sha}`);
        }
        remaining();
        return;
      }
      await Bun.sleep(Math.min(pollIntervalMs, remaining()));
    }
  }

  return { assertCurrentHead, waitForSuccess };
}
