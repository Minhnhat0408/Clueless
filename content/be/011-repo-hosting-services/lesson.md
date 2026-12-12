---
id: be-011-repo-hosting-services
domain: be
title: "Repo hosting: remote, pull request, review và CI"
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
  - "Bạn chạy `git fetch origin`. Branch `main` local của bạn và các file trong thư mục làm việc có thay đổi không?"
  - "Repo bật \"require status checks\" cho `main`. Một PR có test đỏ nhưng đã được 2 người approve: có merge được không?"
---
# Repo hosting: remote, pull request, review và CI

## Vấn đề: Git phân tán, nhưng team cần một chỗ hẹn

Git không cần server: mỗi clone là một repo đầy đủ (xem [[be-010-version-control-systems|Git từ bên trong]]). Nhưng một team cần **một bản được coi là chuẩn**, một chỗ để xem và bàn về thay đổi trước khi gộp, và một thứ tự động chạy test. **Repo hosting service** như GitHub, GitLab, Bitbucket cung cấp đúng ba thứ đó: một Git server, giao diện **review**, và móc nối sang **CI**.

## Cơ chế 1: remote và remote-tracking branch

**Remote** là tên gắn cho URL của một repo khác. `git clone` tự đặt tên remote nguồn là `origin`; cái tên không có gì đặc biệt.

Khi bạn giao tiếp với remote, Git lưu lại vị trí các branch bên đó dưới dạng **remote-tracking branch** như `origin/main`: một ref **chỉ đọc** ở local, ghi nhớ "lần cuối nói chuyện với server thì `main` bên đó ở commit nào".

- `git fetch origin`: tải object mới và **dời `origin/main`**, nhưng **không đụng** branch local và thư mục làm việc của bạn.
- `git pull`: về cơ bản là `fetch` rồi `merge` (gộp `origin/main` vào branch hiện tại), hoặc rebase tuỳ cấu hình `pull.rebase`; khi hai bên rẽ nhánh mà chưa cấu hình, Git bắt bạn chọn.
- `git push origin feature`: gửi commit và cập nhật branch `feature` trên server.

```bash
git fetch origin
git log --oneline main..origin/main   # commit trên server mà local chưa có
git branch -vv                        # ahead/behind so với upstream, tính theo lần fetch cuối
```

## Cơ chế 2: pull request / merge request

**Pull request** (GitHub, Bitbucket) hay **merge request** (GitLab) là cùng một ý: một *đề xuất gộp* branch này (head/source) vào branch kia (base/destination), kèm chỗ thảo luận. Bản thân Git không có khái niệm PR; đây là tính năng của nền tảng hosting.

Một PR gồm: **diff** giữa hai branch, danh sách commit, mô tả, **comment** gắn vào từng dòng code, trạng thái **approve**, và kết quả **CI pipeline**. Push thêm commit lên head branch thì PR hiện commit mới. GitHub còn giữ ref riêng cho mỗi PR, nên bạn kéo PR của người khác về máy được:

```bash
git fetch origin pull/42/head:pr-42    # ref chỉ đọc do GitHub quản lý
git switch pr-42
```

```mermaid
flowchart LR
  B["Tạo branch, commit"] --> P["push lên origin"]
  P --> PR["Mở PR vào main"]
  PR --> CI["CI chạy test"]
  PR --> R["Reviewer comment, approve"]
  CI --> G{"Đủ điều kiện bảo vệ branch?"}
  R --> G
  G -->|"có"| M["Merge"]
  G -->|"chưa"| B
```

**Merge PR** có ba cách trên GitHub: **merge commit** (giữ mọi commit + một merge commit), **squash and merge** (gom thành một commit), **rebase and merge** (áp từng commit lên base, không merge commit; hash mới). Chọn cách nào là chọn kiểu lịch sử cho `main`.

## Cơ chế 3: CI hook và protected branch

**CI hook.** Khi PR được mở hay có commit mới, nền tảng phát một **event** và hệ thống CI chạy pipeline. Với GitHub Actions, event `pull_request` mặc định chạy với các loại `opened`, `synchronize` (có commit mới), `reopened`. Workflow chạy trên **merge commit thử** (`refs/pull/<số>/merge`), tức kết quả *nếu gộp vào base*, không chỉ head branch. PR từ **fork** không nhận secret và token chỉ có quyền đọc: người lạ không lấy được credential qua PR. GitLab gắn pipeline trực tiếp vào merge request.

**Protected branch** biến quy trình thành luật. Trên GitHub, một rule cho `main` có thể yêu cầu:

- PR phải có đủ số **review approve** (có thể bắt buộc code owner);
- **status check** bắt buộc phải ở trạng thái successful, skipped hoặc neutral, tuỳ chọn yêu cầu branch phải cập nhật với base;
- mọi **conversation** đã được resolve; **lịch sử tuyến tính**; commit có chữ ký;
- giới hạn ai được push; **force push** và **xoá branch** bị tắt mặc định.

Vì vậy pre-question 2: test đỏ thì **không merge được**, dù bao nhiêu người approve. GitLab có cơ chế tương tự (approval rule, thread chưa resolve chặn merge).

## GitHub, GitLab, Bitbucket khác gì

Cả ba đều host Git, có PR/MR, review, quyền truy cập và CI. Khác biệt thường nằm ở **hệ sinh thái**: GitHub có cộng đồng open source lớn và Actions; GitLab gom cả vòng đời (CI/CD, registry) vào một sản phẩm và có bản tự host; Bitbucket gắn chặt với Jira và các công cụ Atlassian. Nguyên lý remote, PR, review, CI, protected branch là chung; đổi nền tảng chủ yếu là đổi tên nút bấm.

## Khi làm việc hằng ngày

- `fetch` thường xuyên; `pull` khi bạn sẵn sàng gộp.
- PR nhỏ, một mục đích, mô tả rõ: reviewer đọc được trong một lần.
- Đọc log CI trước khi hỏi người khác; CI chạy trên merge commit thử nên có thể đỏ dù branch của bạn xanh.
- Pipeline build và deploy sau khi merge là chủ đề của [[be-056-ci-cd|CI/CD]].

## Roadmap.sh

> Repo hosting services provide storage, management, and collaboration tools for version-controlled code repositories. Support Git, Mercurial, Subversion with features like branching, pull requests, issue tracking, code review, and CI/CD integration. Popular services: GitHub, GitLab, Bitbucket.
>
> — roadmap.sh/backend, node "Repo Hosting Services"

Links: https://docs.github.com · https://docs.gitlab.com/ · https://bitbucket.org/product/guides/getting-started/overview
