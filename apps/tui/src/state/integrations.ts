import { createPullRequestEnvironmentAtoms } from "@t3tools/client-runtime/state/pull-requests";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime.ts";

/** Pull requests, issues, usage and workflows: the web pages, read on demand. */
export const pullRequestEnvironment = createPullRequestEnvironmentAtoms(connectionAtomRuntime);

export const listPullRequests = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:pull-requests:list",
  tag: WS_METHODS.pullRequestsList,
});

export const pullRequestDetail = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:pull-requests:detail",
  tag: WS_METHODS.pullRequestsDetail,
});

export const pullRequestChecks = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:pull-requests:checks",
  tag: WS_METHODS.pullRequestsChecks,
});

export const listIssueTrackers = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:issue-trackers:list",
  tag: WS_METHODS.issueTrackersList,
});

export const listIssues = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:issues:list",
  tag: WS_METHODS.issuesList,
});

export const issueDetail = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:issues:detail",
  tag: WS_METHODS.issuesDetail,
});

export const usageSummary = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:usage:summary",
  tag: WS_METHODS.serverGetUsageSummary,
});

export const workflowRun = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:workflows:get",
  tag: WS_METHODS.workflowsGet,
});

export const workflowDefinitions = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tui:workflows:definitions",
  tag: WS_METHODS.workflowsGetDefinition,
});
