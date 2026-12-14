---
id: aws-012-s3-fundamentals-buckets
domain: aws
title: "S3 Fundamentals & Buckets"
order: 12
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/gpbucketnamespaces.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/BucketRestrictions.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-keys.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingMetadata.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/transfer-acceleration.html
  - https://aws.amazon.com/blogs/aws/amazon-s3-update-strong-read-after-write-consistency/
preQuestions:
  - "An app writes 20,000 small objects per second, all under the key prefix `uploads/`. Will S3 keep up, return errors, or silently queue the writes?"
  - "You need to store a single 80 GB video file in S3 from a script. Can one `PutObject` call do it? If not, what does the script have to do?"
---
# S3 Fundamentals & Buckets

## The problem: storage that isn't a disk

A disk (EBS) or a file share (EFS) gives you a filesystem: directories, rename, append, lock a file, edit byte 4,000 in place. That model is hard to scale to trillions of files across a whole Region. **Amazon S3 (Simple Storage Service)** gives most of it up. You store whole **objects** in a **bucket** and reach them only through an HTTPS API (`PUT`, `GET`, `DELETE`, `LIST`). In exchange you get practically unlimited capacity, 11 nines of designed durability, and no capacity planning.

## The mechanism: a flat key-value store

Some terms first.

- **Object**: the data bytes plus **metadata** (name-value pairs). System metadata such as `Content-Type` is set by S3 or the HTTP headers. User metadata starts with `x-amz-meta-` and is limited to **2 KB**. You cannot modify part of an object. You upload a replacement.
- **Key**: the object's full name inside the bucket, for example `photos/2026/cat.jpg`, up to **1,024 bytes**. The whole string is the key. There is no separate "folder" and "filename".
- **Prefix**: any leading part of a key, such as `photos/` or `photos/2026/`. To S3, `/` is just a character. The console *draws* folders by listing with `prefix=photos/` and `delimiter=/` and grouping the results.
- **Bucket**: the container. It lives in **one Region**, is owned by **one account**, and both its name and its Region are **fixed forever**. By default an account can create **10,000 general purpose buckets** (adjustable through Service Quotas). An object is addressed by bucket + key, plus a version ID if versioning is on.
- **ARN** (Amazon Resource Name): `arn:aws:s3:::my-bucket` for the bucket and `arn:aws:s3:::my-bucket/*` for its objects. The Region and account fields are empty, which is why you see `:::`.

Because the namespace is flat, "renaming a folder" means copying every object to a new key and deleting the old one. There is no atomic folder move.

### Bucket names

General purpose bucket names live in a **global namespace per partition**: one name, one owner, across every account in every Region of `aws` (or `aws-cn`, `aws-us-gov`, `aws-eusc`). Creating a name someone else owns returns `409 BucketAlreadyExists`. The rules:

- 3–63 characters: lowercase letters, numbers, `.` and `-` only;
- must start and end with a letter or number;
- no two adjacent periods, and not formatted like an IP address;
- reserved prefixes and suffixes such as `xn--`, `sthree-` and `-s3alias`.

**Avoid dots.** The wildcard TLS certificate for virtual-hosted URLs (`https://my-bucket.s3.<region>.amazonaws.com`) does not match names that contain a dot, and Transfer Acceleration refuses dotted names.

**As of 2026** you can also create a bucket in your **account regional namespace**. The name ends in your account ID, the Region and `-an`, and no other account can ever create it. That matters because a deleted global name can be re-registered by a stranger, who would then receive any traffic still aimed at it.

### Uploads and multipart upload

| Method | Max object size |
|---|---|
| Single `PutObject` (CLI, SDK or API) | **5 GB** |
| S3 console | **160 GB** |
| **Multipart upload** | **50 TB** (48.8 TiB, which AWS rounds to 50 TB) |

**On the exam** the maximum object size is **5 TB**. **As of 2026** it is **50 TB**: 10,000 parts × up to 5 GiB each. AWS says to consider multipart upload from about **100 MB**, and above 5 GB it is mandatory.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as S3
  C->>S: CreateMultipartUpload
  S-->>C: UploadId
  par parallel parts
    C->>S: UploadPart 1 with UploadId
    S-->>C: ETag 1
  and
    C->>S: UploadPart 2 with UploadId
    S-->>C: ETag 2
  end
  Note over C,S: a failed part is retried alone
  C->>S: CompleteMultipartUpload with part numbers and ETags
  S-->>C: object now visible
```

Each part is between **5 MiB and 5 GiB** (the last part can be smaller), parts can arrive in any order over parallel connections, and only `CompleteMultipartUpload` creates the visible object. If a client never completes or aborts the upload, the parts **stay in the bucket, are billed, and do not show in normal object listings**. The fix is a lifecycle rule with **`AbortIncompleteMultipartUpload`** after N days (AWS's example uses 7).

### Request rates and prefixes

S3 scales request capacity per **partitioned prefix**. Each one supports **at least 3,500 `PUT`/`COPY`/`POST`/`DELETE` per second**. For reads, **the exam number is 5,500 `GET`/`HEAD`** per second. **As of 2026** the docs say **11,000**. The number of prefixes is unlimited, so you scale by spreading keys across many prefixes; adding a few hash characters at the start of each key is AWS's own suggestion. Scaling is **gradual**. During a sudden ramp, S3 returns **`503 Slow Down`** until it has repartitioned. Clients retry with backoff, and you never request a quota increase for this.

Other performance levers:

- **byte-range fetches**: read part of an object, or read ranges in parallel;
- **Transfer Acceleration**: uploads enter at the nearest CloudFront edge and travel on the AWS backbone, which helps distant clients;
- **CloudFront** or **ElastiCache**: caching in front of S3.

### Consistency

Since December 2020, S3 gives **strong read-after-write consistency** for `PUT` and `DELETE` in all Regions, including overwrites and listings. A `GET` after a successful `PUT` returns the new data. What S3 still does **not** give you:

- **No locking.** Two concurrent `PUT`s to the same key resolve as **last writer wins**. To refuse an overwrite instead, send a conditional write with the `If-None-Match` header.
- **No multi-key transactions.**
- **Bucket configuration is eventually consistent.** AWS suggests waiting 15 minutes after first enabling versioning before you write.

## Bucket types

**General purpose** buckets, the default type, support every storage class except S3 Express One Zone. Most of those classes store data across **at least 3 AZs**, and One Zone-IA uses 1. **As of 2026** there are also:

- **directory buckets**: single-AZ or Local Zone, with real hierarchical directories, backing S3 Express One Zone;
- **table buckets**: Apache Iceberg tables for analytics;
- **vector buckets**: embeddings for similarity search.

The exam focuses on general purpose buckets. Storage classes are covered in [[aws-015-s3-storage-classes-part-1|storage classes]].

## When S3 is the wrong tool

S3 is wrong when you need:

- a mounted POSIX filesystem shared by many instances: use [[aws-060-efs|EFS]];
- a boot or database volume with in-place block writes: use EBS;
- frequent small edits to the same file: S3 has no append and no partial write.

S3 is right for static assets, backups, data lakes, logs and anything written once and read many times. It can even serve a static website itself, covered in [[aws-019-s3-advanced-features|S3 advanced features]].

## Worked scenario: an 80 GB upload over a flaky link

A media team uploads 80 GB raw videos from an office far from the bucket's Region.

```bash
# The high-level CLI switches to multipart automatically above the threshold
aws configure set default.s3.multipart_threshold 100MB
aws configure set default.s3.multipart_chunksize 256MB
aws s3 cp raw-0142.mov s3://media-raw-ingest/2026/12/raw-0142.mov
# 80 GB / 256 MB = 320 parts, well under the 10,000-part limit
```

Single `PUT` is impossible here (5 GB cap). With multipart, a dropped connection retries only one 256 MB part. If uploads are still slow because of distance, enable **Transfer Acceleration** on the bucket; note that the name has no dots. Finally, add a lifecycle rule that aborts incomplete multipart uploads after 7 days, so crashed uploads stop accruing storage charges. Lifecycle rules are covered in [[aws-017-s3-lifecycle-replication]].

## Exam tips & traps

- **"Large file, unreliable network, faster upload"** → **multipart upload**. Mandatory above **5 GB**. Max object: **5 TB on the exam, 50 TB as of 2026**.
- **"Storage bill grows but object count doesn't"** → incomplete multipart parts. Fix with a lifecycle **`AbortIncompleteMultipartUpload`** rule.
- **"Need more than 3,500 writes/s or 5,500 reads/s"** → **spread keys across more prefixes**. Raising a quota is the classic wrong answer, and `503 Slow Down` during a ramp is normal.
- **"Distant users upload slowly"** → **Transfer Acceleration**. Bucket names must not contain dots.
- **"Mount as a filesystem" or "edit part of a file in place"** → not S3. Use EFS or EBS.
- **"Read returns stale data after an overwrite"** → wrong since 2020. S3 is **strongly consistent**. Concurrent writers are still **last writer wins**.
- **"Move the bucket to another Region" or "rename the bucket"** → impossible. Create a new bucket and copy or replicate.
- Bucket names are 3–63 characters, lowercase, no underscores, and globally unique per partition. The default quota is 10,000 buckets per account.
