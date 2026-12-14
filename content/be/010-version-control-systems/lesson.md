---
id: be-010-version-control-systems
domain: be
title: "Git from the inside: blobs, trees, commits and pointers"
order: 10
section: Version Control Systems
roadmap: https://roadmap.sh/backend
sources:
  - https://git-scm.com/book/en/v2/Git-Internals-Git-Objects
  - https://git-scm.com/book/en/v2/Git-Internals-Git-References
  - https://git-scm.com/book/en/v2/Git-Branching-Basic-Branching-and-Merging
  - https://git-scm.com/book/en/v2/Git-Branching-Rebasing
preQuestions:
  - "A repo has 10,000 files. You change exactly 1 file and commit. Does Git store copies of all 10,000 files, only the diff of that 1 file, or something else?"
  - "You run `git branch feature` on a 2 GB repo. How much data does Git have to copy: about 2 GB, a few MB, or about 41 bytes?"
---
# Git from the inside: blobs, trees, commits and pointers

## The problem: storing the history of a whole directory

A **version control system (VCS)** records the states of a code directory over time, so you can go back to an old version, see who changed what, and let several people edit in parallel and then combine the work. Git is a **distributed** VCS: every clone has the *entire* history, not just the latest version.

If you use Git daily through an AI tool or an IDE, it's easy to treat it as a black box: `add`, `commit`, `push`, and panic at a conflict. Underneath, though, there are just **3 kinds of object** and **a few text files holding pointers**. Understand those two things and you can predict almost everything Git does.

## Mechanism 1: Git is a content-addressed key–value store

Pro Git calls Git a **content-addressable filesystem**: you hand it some content and Git gives back a **key**, the **SHA-1** hash (40 hex characters) of that very content. Same content ⇒ same key, on every machine.

How the key is computed: Git builds a **header** made of the *object type*, a space, the *size* (in bytes) and a `\0` byte, appends the content, and SHA-1 hashes the whole thing. The content is then compressed with **zlib** and written to `.git/objects/`, in a subdirectory named after the **first 2 characters** of the hash, with a file name made of the **remaining 38**. (That is the *initial* storage, called a loose object. Later Git may pack many objects into a packfile to save space, but the key doesn't change.)

You can check this yourself; the result is identical on every machine:

```bash
echo hello | git hash-object --stdin
# ce013625030ba8dba906f756967f9e9ca394464a

printf 'blob 6\0hello\n' | shasum      # "hello\n" is 6 bytes long
# ce013625030ba8dba906f756967f9e9ca394464a  -
```

Both commands give the same hash: `git hash-object` does nothing mysterious, it is just the SHA-1 of `"blob 6\0hello\n"`.

## Mechanism 2: three kinds of object

- **Blob**: the *content* of one file. A blob **does not contain the file name**. Two files with different names but identical content share one blob.
- **Tree**: corresponds to a *directory*. Each line (entry) holds a **mode**, a type, a hash and a name: `100644` regular file, `100755` executable, `120000` symlink, `040000` subdirectory (another tree).
- **Commit**: a *snapshot*. It points to **one root tree** (the whole project at that moment) and to its **parent commit(s)** (none, one or several), plus author, committer, timestamps and a message.

See it for yourself with `git cat-file` (`-t` prints the object type, `-p` prints its content). The output below is illustrative: tree and commit hashes depend on your name, email and time.

```bash
$ git cat-file -p HEAD
tree 69eef2311607419b6b70e9b57710663eb36aee70
author An <an@x.vn> 1797040800 +0700
committer An <an@x.vn> 1797040800 +0700

first

$ git cat-file -p 'HEAD^{tree}'
100644 blob ce013625030ba8dba906f756967f9e9ca394464a	a.txt
040000 tree 5f6ed9bfb37c89a89c650f1d713723d459bfcdd9	src

$ git cat-file -p ce01362
hello
```

**A commit is a snapshot, not a diff.** So what happens when you change 1 file in a 10,000-file repo? Git creates **1 new blob** for that file, **new trees** for the directories along its path (because one of their entries changed hash), and 1 new commit. Every other file and directory keeps its hash and is simply **pointed to again**, not copied. The diff that `git log -p` shows is *computed when you look*, by comparing two trees.

```mermaid
flowchart LR
  C2["commit B"] -->|parent| C1["commit A"]
  C1 --> T1["root tree v1"]
  C2 --> T2["root tree v2"]
  T1 --> BA["old a.txt blob"]
  T2 --> BA2["new a.txt blob"]
  T1 --> S["tree src"]
  T2 --> S
```

In the diagram, commit B only changes `a.txt`, so the `src` tree is shared.

## Mechanism 3: branches and HEAD are just pointers

40-character hashes are hard to remember, so Git has **refs** (references): text files containing a hash, under `.git/refs/`.

- **Branch** = a file in `.git/refs/heads/` holding the hash of the *latest* commit on that branch. Pro Git: a branch is "a simple pointer or reference to the head of a line of work".
- **HEAD** = the file `.git/HEAD`. Usually it is a **symbolic ref**: it holds the *name* of a branch rather than a hash, e.g. `ref: refs/heads/main`. It answers "which branch will the next commit attach to?".
- **Detached HEAD**: when you check out a commit, a tag or a remote branch directly, `.git/HEAD` holds a *hash* instead of a branch name. New commits made then belong to no branch.
- **Tag** (lightweight) = a ref in `.git/refs/tags/`, like a branch but it **never moves**.

```bash
$ cat .git/HEAD
ref: refs/heads/main
$ cat .git/refs/heads/main
3854ef7def3769925a8a72ac006cf20da7aee7ca      # illustrative
```

That's why `git branch feature` only creates a file containing a 40-character hash plus a newline (41 bytes), however big the repo is. When you commit on `main`, Git writes the new commit (parent = the old commit) and then **overwrites the hash in the branch file** HEAD points to. That's all it takes for a branch to "follow" new commits. (After `git gc`, refs may be packed into `.git/packed-refs`; Git 3.0 is expected to switch the default for new repos to reftable and SHA-256 (64 hex characters). The idea "branch = pointer" stays the same.)

## Combining branches: merge vs rebase

Suppose `main` and `feature` split from a common commit **base**, and each side has its own commits.

**Fast-forward.** If `main` has no new commits since base, i.e. `main`'s commit lies on `feature`'s line of history, there is nothing to combine: Git just **moves the `main` pointer** to the tip of `feature`.

**Three-way merge.** If both sides have their own commits, Git compares **three snapshots**: the two branch tips and the **common ancestor** (the nearest shared ancestor). Whatever only one side changed relative to the ancestor is taken from that side. The result is a **merge commit** with **two parents**.

**Rebase.** `git rebase main` (while on `feature`) works differently: it finds the common ancestor, takes the diff of each of `feature`'s own commits, **resets** `feature` to the tip of `main`, then **replays each diff**, creating **new commits** (new hashes, because the parent changed). The final snapshot is identical to the merge; only the *history* differs: one straight line instead of a fork. The old commits are left behind.

```mermaid
flowchart LR
  subgraph Merge
    A1["base"] --> M1["main: M"]
    A1 --> F1["feature: F"]
    M1 --> MC["merge commit, 2 parents"]
    F1 --> MC
  end
  subgraph Rebase
    A2["base"] --> M2["main: M"]
    M2 --> F2["new F', new hash"]
  end
```

(Arrows in this diagram follow time, the opposite direction of the `parent` pointers.)

Pro Git's golden rule: **do not rebase commits that exist outside your repository and that people may have based work on**. Rebase replaces old commits with new ones; anyone who already pulled the old commits ends up with two versions of the same change. Rebasing local commits before you push, to tidy history, is safe.

## What a conflict really is

A **merge conflict** happens when, in a three-way merge, **both sides changed the same region of the same file**, in different ways. Git can't guess, so it stops, creates no merge commit, and writes both versions into the file:

```text
hello
<<<<<<< HEAD
yo
=======
hi
>>>>>>> feature
```

Above `=======` is the `HEAD` version (the branch you're on); below is the version from the branch being merged in. To resolve: edit the file to the correct content, delete the three marker lines, `git add` the file (staging = marking it resolved), then `git commit`. Rebase can hit conflicts too, on each replayed commit.

If the two sides change two different files, or two distant regions of one file, there is **no** conflict. A conflict is about *the same spot*, not *the same file*.

## Try it now (2 minutes)

```bash
mkdir demo && cd demo && git init -b main
echo hello > a.txt && git add . && git commit -m first
git cat-file -p HEAD          # commit -> tree
cat .git/HEAD .git/refs/heads/main
git switch -c feature && echo hi >> a.txt && git commit -am second
git switch main && echo yo >> a.txt && git commit -am third
git merge feature             # CONFLICT: both changed line 2 of a.txt
```

## Summary you should be able to explain back

- Git stores objects by the SHA-1 of their content: blob (file content), tree (directory), commit (root tree + parent + metadata).
- A commit is a snapshot; unchanged parts are pointed to again, not copied; diffs are computed when viewed.
- A branch is a file holding a hash; HEAD usually points to a branch name; creating a branch is nearly free.
- Merge keeps forked history (a merge commit with 2 parents); rebase rewrites commits into a straight line, so don't rebase what's already shared.
- Conflict = both sides changed the same region differently relative to the common ancestor.

Next step: putting the repo on a server and working as a team through pull requests, see [[be-011-repo-hosting-services|Repo hosting]].

## Roadmap.sh

> Version Control Systems (VCS) manage and track code changes over time, enabling efficient collaboration. Record file changes, allow reverting to previous versions, and maintain modification history. Can be centralized (Subversion) or distributed (Git, Mercurial) for collaboration and code integrity.
>
> — roadmap.sh/backend, node "Version Control Systems"

Links: https://roadmap.sh/git-github · https://www.atlassian.com/git/tutorials/what-is-version-control
