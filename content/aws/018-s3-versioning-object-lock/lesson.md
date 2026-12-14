---
id: aws-018-s3-versioning-object-lock
domain: aws
title: "S3 Versioning, MFA Delete & Object Lock"
order: 18
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeleteMarker.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/AddingObjectstoVersionSuspendedBuckets.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/MultiFactorAuthenticationDelete.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock-configure.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock-managing.html
  - https://aws.amazon.com/s3/faqs/
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-configuration-examples.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html
preQuestions:
  - "In a bucket with versioning enabled, you run a plain `aws s3 rm s3://bucket/report.pdf`. Is the data gone, and are you still paying for it?"
  - "An object version is locked in Compliance mode for 7 years. On day 10 the account's root user tries to permanently delete that version. What happens?"
---
# S3 Versioning, MFA Delete & Object Lock

Three layers of protection, each against a different threat:

- **Versioning** protects against **accidents**: overwrites and deletes you can undo.
- **MFA Delete** adds a second factor to the two most dangerous versioning operations.
- **Object Lock** makes a version **impossible to delete or overwrite** for a period. It protects against **intent** (ransomware, a malicious insider) and satisfies regulators.

## The problem

Without versioning, a `PUT` to an existing key replaces the bytes and a `DELETE` removes them. A buggy deploy that overwrites `config.json`, or a script that runs `rm --recursive` on the wrong prefix, is unrecoverable. Backups help, but restoring them is slow. You want undo built into the bucket.

## Versioning: the mechanism

A bucket is always in one of three states:

```mermaid
stateDiagram-v2
    [*] --> Unversioned
    Unversioned --> Enabled: enable versioning
    Enabled --> Suspended: suspend
    Suspended --> Enabled: re-enable
```

There is no arrow back to *Unversioned*: **once enabled, versioning can only be suspended, never turned off.** The state applies to every object in the bucket, never to a subset.

With versioning **enabled**, an object is no longer "key → bytes". It is "key → a stack of versions", each with a unique **version ID**.

- **`PUT`** pushes a new version on top. The old one becomes **noncurrent** and stays there, billed.
- **`GET` without a version ID** returns the top (current) version. `GET ?versionId=…` returns any specific one.
- **`DELETE` without a version ID** deletes nothing. S3 pushes a **delete marker** on top: a placeholder with a key and a version ID but no data. A plain `GET` now returns **404**, and listings hide the key, but every version is still there.
- **`DELETE` with a version ID** permanently destroys that one version. This is the only real delete.
- **Undelete** = permanently delete the delete marker. The version below becomes current again.

![A key photo.gif with a delete marker on top of two older versions: GetObject returns 404 Not Found](https://docs.aws.amazon.com/AmazonS3/latest/userguide/images/versioning_DELETE_NoObjectFound.png)
*Figure: a delete marker is the current version, so a plain GET returns 404, but the versions underneath remain. Source: [Amazon S3 User Guide: Working with delete markers](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeleteMarker.html)*

Objects that existed before versioning was enabled have version ID **`null`**. When versioning is **suspended**, existing versions are kept, but new writes get version ID `null` and overwrite any existing `null` version. Suspending stops the stack from growing. It does not shrink it.

### The cost consequence

**Each version is a full copy, not a diff.** Three versions of a 1 GB object bill as 3 GB. A versioned bucket that is written often grows without limit unless you add lifecycle rules for **noncurrent versions**: transition them to cheaper classes, then expire them after N days or keep only the newest N. If the bucket already had an expiration rule before you enabled versioning, that rule now only adds delete markers. You must add a `NoncurrentVersionExpiration` rule to really free space (see [[aws-017-s3-lifecycle-replication|Lifecycle & Replication]]).

**Leftover delete markers cost something too.** Once a lifecycle rule has expired every noncurrent version of a key, the delete marker on top is the only thing left: AWS calls it an **expired object delete marker**. It holds no data and plain listings (`ListObjectsV2`) do not show it, only `ListObjectVersions` does, but it still accrues a **minimal storage charge** (the size of its key name, billed as S3 Standard) and clutters version listings. When the delete marker is the only version left, S3's `Expiration` processing removes it on its own. The explicit **`ExpiredObjectDeleteMarker`** action in an `Expiration` block is for the case where the current versions were deleted by hand, which leaves markers behind once a `NoncurrentVersionExpiration` rule clears what was under them. The complete "keep a versioned bucket small" recipe is therefore two actions together: `NoncurrentVersionExpiration` (delete old versions) plus `ExpiredObjectDeleteMarker` (remove the orphaned markers). Two rules from the AWS docs: the action **cannot be combined with `Days` in the same rule** (an expiration rule with `Days` already cleans up old-enough markers on its own), and a rule that uses it **cannot have a tag-based filter**.

Versioning is also a prerequisite for **replication** and for **Object Lock**.

## MFA Delete: narrower than it sounds

MFA Delete requires a valid MFA code in the request for exactly **two** operations:

1. permanently deleting an object version;
2. changing the bucket's versioning state.

It does **not** block a simple `DELETE` that only adds a marker.

The constraints are the exam material:

- **Only the bucket owner's root user** can enable it.
- It **cannot be enabled in the console**, only through the CLI or API.
- It **cannot be used with lifecycle configurations**.

Do not confuse it with MFA-protected API access, which is an IAM or bucket-policy condition on `aws:MultiFactorAuthPresent` (see [[aws-013-s3-security|S3 Security]]).

## Object Lock: WORM for object versions

**WORM** means write once, read many. Object Lock stores lock information in an object *version's* metadata. That version cannot be deleted or overwritten in place until the lock expires.

Two independent mechanisms, which can be combined:

- A **retention period**: protection until a *retain-until date*. You set it per version, or as a **bucket default** in days or years that applies to new versions. An explicit setting on a `PUT` overrides the bucket default.
- A **legal hold**: protection with **no expiry**, until someone with `s3:PutObjectLegalHold` removes it. Use it for a lawsuit or audit of unknown length. When both apply, the version stays locked until the retention period has expired **and** the hold is removed.

A retention period has one of two **modes**:

| | Governance | Compliance |
|---|---|---|
| Delete or shorten early? | Yes, with `s3:BypassGovernanceRetention` **and** the header `x-amz-bypass-governance-retention:true` | **No one**, not even the root user |
| Change the mode? | Yes, with the bypass permission | Never |
| Extend? | Yes | Yes |
| Escape hatch | The bypass permission | Only deleting the AWS account |
| Typical use | Internal policy, testing a retention setup | SEC 17a-4, CFTC, FINRA records |

The S3 console sends the bypass header automatically. A user who holds the bypass permission can therefore delete a Governance-locked object with an ordinary click.

### What Object Lock does *not* stop

```mermaid
flowchart TD
    D["DELETE on a locked object"] --> Q{"Version ID given?"}
    Q -->|"No, simple delete"| M["200 OK, delete marker added"]
    Q -->|"Yes, permanent delete"| X["Access denied, version protected"]
    M --> K["Locked version still exists and is still billed"]
```

- A **simple `DELETE` still succeeds.** It just lays a delete marker over the locked version. Delete markers themselves are not WORM-protected.
- A new **`PUT` to the same key succeeds** and creates a new version. The locked version stays unchanged underneath.
- **Lifecycle keeps running** and can add delete markers, but a lifecycle expiration **cannot delete a locked version**. Object Lock is the one control that overrides lifecycle.

Object Lock is **permanent**: once enabled on a bucket, you can never disable it, and you can never suspend versioning on that bucket. A bucket with Object Lock also can't be a destination for server access logs. If replication runs from a locked bucket, the destination needs Object Lock too, and retention settings replicate with the objects.

**On the exam vs 2026:**

- **On the exam**, you can only enable Object Lock when you create the bucket. Older material says that enabling it later requires AWS Support.
- **As of 2026**, you can enable it on an **existing** bucket from the console, CLI or API.
- **Newer than the exam:** AWS has added **variable retention**. You place an *event hold* and a duration, and S3 sets the retain-until date when the event hold is released. Expect exam questions to use only fixed dates and legal holds.

## When to use which

- **Accidental overwrite or delete**: versioning, plus noncurrent-version lifecycle rules to control cost.
- **Extra protection against permanent deletes, at low ceremony**: MFA Delete. It has limits: it is root-only, CLI-only and incompatible with lifecycle.
- **Regulatory WORM**: Object Lock in **Compliance** mode. Never pick it "just to be safe" when the scenario needs flexibility, because nobody can undo it.
- **Immutable for most users, with an emergency override for admins**: **Governance** mode.
- **Freeze for an unknown duration**: **legal hold**.
- **Ransomware-proof backups**: versioning, Object Lock (Compliance) and replication to a separate account.

## Worked scenario: undo, then lock

The following commands and comments show the flow (outputs are illustrative).

```bash
aws s3api put-bucket-versioning --bucket invoices \
  --versioning-configuration Status=Enabled

aws s3 cp inv-001.pdf s3://invoices/inv-001.pdf     # version A
aws s3 cp inv-001.pdf s3://invoices/inv-001.pdf     # version B, A is now noncurrent
aws s3 rm s3://invoices/inv-001.pdf                 # adds delete marker M

aws s3api list-object-versions --bucket invoices --prefix inv-001.pdf
# DeleteMarkers: M (IsLatest: true)
# Versions:      B, A (both still stored and billed)

aws s3api delete-object --bucket invoices --key inv-001.pdf --version-id M
# Removing the marker "undeletes": B is current again

aws s3api put-object-retention --bucket invoices --key inv-001.pdf \
  --version-id B --retention '{"Mode":"COMPLIANCE","RetainUntilDate":"2033-12-31T00:00:00Z"}'

aws s3api delete-object --bucket invoices --key inv-001.pdf --version-id B
# AccessDenied, for every principal including root, until 2033-12-31
```

## Exam tips & traps

- **Stem keywords:**
  - "recover from accidental overwrite/delete" → **versioning**;
  - "WORM", "SEC 17a-4", "no one, including root" → **Object Lock, Compliance**;
  - "admins may override" → **Governance**;
  - "duration unknown, litigation" → **legal hold**.
- **Classic wrong answer:** "suspend or disable versioning to delete old versions." Versioning can't be disabled, and suspending keeps every existing version. Use **lifecycle noncurrent-version expiration**.
- **Classic wrong answer:** MFA Delete or a bucket policy as a regulatory WORM control. **Object Lock** is the feature assessed for SEC 17a-4, CFTC and FINRA.
- **"Versioned bucket keeps growing, remove old versions AND the leftover delete markers"** → lifecycle **`NoncurrentVersionExpiration`** plus **`ExpiredObjectDeleteMarker`**. Expiring only current versions just piles up more delete markers, unless noncurrent versions are also expired (a `Days` rule then cleans up old-enough markers once nothing sits beneath them).
- **Delete markers:**
  - a delete marker is **not** a deletion;
  - Object Lock **doesn't block** a simple `DELETE`;
  - only a version-ID delete is permanent.
- **MFA Delete:**
  - root only;
  - CLI or API only;
  - covers exactly two operations;
  - not compatible with lifecycle.
- Compliance retention can be **extended, never shortened**. Object Lock can never be disabled once it is on.
- **Numbers:** a bucket policy can cap retention periods with `s3:object-lock-remaining-retention-days`. The maximum allowable retention is 100 years.
