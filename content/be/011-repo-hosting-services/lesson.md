---
id: be-011-repo-hosting-services
domain: be
title: "Repo hosting: remotes, pull requests, review and CI"
order: 11
section: Repo Hosting Services
roadmap: https://roadmap.sh/backend
sources:
  - https://git-scm.com/book/en/v2/Git-Branching-Remote-Branches
  - https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/about-pull-requests
  - https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/checking-out-pull-requests-locally
  - https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/incorporating-changes-from-a-pull-request/about-pull-request-merges
  - https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
  - https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
  - https://docs.gitlab.com/user/project/merge_requests/
  - https://support.atlassian.com/bitbucket-cloud/docs/create-a-pull-request/
preQuestions:
  - "You run `git fetch origin`. Do your local `main` branch and the files in your working directory change?"
  - "A repo has \"require status checks\" enabled for `main`. A PR has failing tests but has been approved by 2 people: can it be merged?"
---
# Repo hosting: remotes, pull requests, review and CI

## The problem: Git is distributed, but a team needs a meeting point

Git needs no server: every clone is a complete repo (see [[be-010-version-control-systems|Git from the inside]]). But a team needs **one copy treated as the source of truth**, a place to view and discuss changes before they are merged, and something that runs the tests automatically. A **repo hosting service** such as GitHub, GitLab or Bitbucket provides exactly those three things: a Git server, a **review** UI, and hooks into **CI**.

## Mechanism 1: remotes and remote-tracking branches

A **remote** is a name attached to the URL of another repo. `git clone` names the source remote `origin` automatically; there's nothing special about the name.

When you talk to a remote, Git records where that remote's branches were as **remote-tracking branches** such as `origin/main`: a **read-only** local ref remembering "the last time I talked to the server, its `main` was at this commit".

- `git fetch origin`: downloads new objects and **moves `origin/main`**, but **doesn't touch** your local branches or working directory.
- `git pull`: basically `fetch` then `merge` (merging `origin/main` into the current branch), or rebase depending on the `pull.rebase` setting; when the two sides have diverged and nothing is configured, Git makes you choose.
- `git push origin feature`: sends the commits and updates the `feature` branch on the server.

```bash
git fetch origin
git log --oneline main..origin/main   # commits on the server that local doesn't have yet
git branch -vv                        # ahead/behind vs upstream, as of the last fetch
```

## Mechanism 2: pull requests / merge requests

A **pull request** (GitHub, Bitbucket) and a **merge request** (GitLab) are the same idea: a *proposal to merge* one branch (head/source) into another (base/destination), with a place to discuss it. Git itself has no concept of a PR; it's a feature of the hosting platform.

A PR consists of: the **diff** between the two branches, the list of commits, a description, **comments** attached to individual lines of code, **approval** status, and the **CI pipeline** results. Push more commits to the head branch and the PR shows them. GitHub also keeps a dedicated ref for each PR, so you can pull someone else's PR onto your machine:

```bash
git fetch origin pull/42/head:pr-42    # read-only ref managed by GitHub
git switch pr-42
```

```mermaid
flowchart LR
  B["Create branch, commit"] --> P["push to origin"]
  P --> PR["Open PR into main"]
  PR --> CI["CI runs tests"]
  PR --> R["Reviewers comment, approve"]
  CI --> G{"Branch protection satisfied?"}
  R --> G
  G -->|"yes"| M["Merge"]
  G -->|"not yet"| B
```

GitHub offers three ways to **merge a PR**: **merge commit** (keeps every commit + one merge commit), **squash and merge** (combines them into one commit), **rebase and merge** (replays each commit onto base, no merge commit; new hashes). Picking one is picking the shape of `main`'s history.

## Mechanism 3: CI hooks and protected branches

**CI hooks.** When a PR is opened or gets new commits, the platform emits an **event** and the CI system runs a pipeline. With GitHub Actions, the `pull_request` event by default runs for the activity types `opened`, `synchronize` (new commits) and `reopened`. The workflow runs on a **test merge commit** (`refs/pull/<number>/merge`), i.e. the result *if merged into base*, not just the head branch. PRs from a **fork** receive no secrets and the token is read-only: strangers can't extract credentials through a PR. GitLab attaches pipelines directly to merge requests.

**Protected branches** turn the process into rules. On GitHub, a rule for `main` can require:

- the PR to have enough **approving reviews** (optionally requiring code owners);
- required **status checks** to be successful, skipped or neutral, optionally requiring the branch to be up to date with base;
- all **conversations** resolved; **linear history**; signed commits;
- limits on who can push; **force pushes** and **branch deletion** are disabled by default.

So for pre-question 2: with failing tests the PR **cannot be merged**, however many people approved it. GitLab has a similar mechanism (approval rules, unresolved threads blocking the merge).

## How GitHub, GitLab and Bitbucket differ

All three host Git, with PRs/MRs, review, access control and CI. The differences usually lie in the **ecosystem**: GitHub has the huge open-source community and Actions; GitLab bundles the whole lifecycle (CI/CD, registry) into one product and has a self-hosted edition; Bitbucket is tightly integrated with Jira and other Atlassian tools. The principles of remotes, PRs, review, CI and protected branches are shared; switching platforms is mostly a matter of renamed buttons.

## Day-to-day habits

- `fetch` often; `pull` when you're ready to integrate.
- Small, single-purpose PRs with a clear description: something a reviewer can read in one pass.
- Read the CI log before asking someone; CI runs on the test merge commit, so it can be red even when your branch is green.
- The build and deploy pipeline after merging is the topic of [[be-056-ci-cd|CI/CD]].

## Roadmap.sh

> Repo hosting services provide storage, management, and collaboration tools for version-controlled code repositories. Support Git, Mercurial, Subversion with features like branching, pull requests, issue tracking, code review, and CI/CD integration. Popular services: GitHub, GitLab, Bitbucket.
>
> — roadmap.sh/backend, node "Repo Hosting Services"

Links: https://docs.github.com · https://docs.gitlab.com/ · https://bitbucket.org/product/guides/getting-started/overview
