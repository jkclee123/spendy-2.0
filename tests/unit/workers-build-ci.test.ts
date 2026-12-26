import { expect, it, vi } from "vitest";

import { createCiGate, requireWorkersBuild } from "../../scripts/workers-build-ci";

const sha = "a".repeat(40);
const env = { WORKERS_CI: "1", WORKERS_CI_BRANCH: "main", WORKERS_CI_COMMIT_SHA: sha };
const run = {
  id: 5,
  run_number: 5,
  run_attempt: 2,
  head_branch: "main",
  head_sha: sha,
  event: "push",
  status: "completed",
  conclusion: "success",
};

it("requires Workers Builds, main, and a full commit SHA", () => {
  expect(requireWorkersBuild(env)).toBe(sha);
  expect(() => requireWorkersBuild({ ...env, WORKERS_CI: undefined })).toThrow("Workers Builds");
  expect(() => requireWorkersBuild({ ...env, WORKERS_CI_BRANCH: "preview" })).toThrow("main");
  expect(() => requireWorkersBuild({ ...env, WORKERS_CI_COMMIT_SHA: sha.slice(0, 7) })).toThrow(
    "full WORKERS_CI_COMMIT_SHA"
  );
});

it.each(["push", "workflow_dispatch"])(
  "accepts a successful %s run for the current SHA",
  async (event) => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ workflow_runs: [] }))
      .mockResolvedValueOnce(
        Response.json({ workflow_runs: [{ ...run, status: "in_progress", conclusion: null }] })
      )
      .mockResolvedValueOnce(Response.json({ workflow_runs: [{ ...run, event }] }))
      .mockResolvedValueOnce(Response.json({ jobs: [{ name: "verify", conclusion: "success" }] }));
    await createCiGate(sha, { request, pollIntervalMs: 1 }).waitForSuccess();
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls[0]?.[0]).toBe(
      `https://api.github.com/repos/jkclee123/spendy-2.0/actions/workflows/ci.yml/runs?branch=main&head_sha=${sha}&per_page=100`
    );
    expect(request.mock.calls[3]?.[0]).toBe(
      "https://api.github.com/repos/jkclee123/spendy-2.0/actions/runs/5/attempts/2/jobs"
    );
  }
);

it("rejects a newer failed run despite a previously successful run", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ workflow_runs: [run, { ...run, run_number: 6, conclusion: "failure" }] })
    );
  await expect(createCiGate(sha, { request }).waitForSuccess()).rejects.toThrow(
    "conclusion failure"
  );
  expect(request).toHaveBeenCalledTimes(1);
});

it("rejects success when verify was skipped", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ workflow_runs: [{ ...run, event: "workflow_dispatch" }] })
    )
    .mockResolvedValueOnce(Response.json({ jobs: [{ name: "verify", conclusion: "skipped" }] }));
  await expect(createCiGate(sha, { request }).waitForSuccess()).rejects.toThrow("verify job");
});

it("times out when CI has no eligible exact-SHA run on main", async () => {
  const request = async () =>
    Response.json({
      workflow_runs: [
        { ...run, head_branch: "preview" },
        { ...run, head_sha: "b".repeat(40) },
        { ...run, event: "pull_request" },
      ],
    });
  await expect(
    createCiGate(sha, { request, timeoutMs: 30, pollIntervalMs: 1 }).waitForSuccess()
  ).rejects.toThrow("Timed out waiting for ci.yml");
});

it("reads the remote main ref again before each operation and rejects a stale head", () => {
  const readRef = vi
    .fn()
    .mockReturnValueOnce(`${sha}\trefs/heads/main`)
    .mockReturnValueOnce(`${"b".repeat(40)}\trefs/heads/main`);
  const gate = createCiGate(sha, { readRef });
  gate.assertCurrentHead();
  expect(gate.assertCurrentHead).toThrow("no longer the head of main");
});

it("fails closed on GitHub API errors", async () => {
  const request = async () => new Response(null, { status: 403 });
  await expect(createCiGate(sha, { request }).waitForSuccess()).rejects.toThrow("HTTP 403");
});
