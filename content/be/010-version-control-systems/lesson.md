---
id: be-010-version-control-systems
domain: be
title: "Git từ bên trong: blob, tree, commit và con trỏ"
order: 10
section: Version Control Systems
roadmap: https://roadmap.sh/backend
sources:
  - https://git-scm.com/book/en/v2/Git-Internals-Git-Objects
  - https://git-scm.com/book/en/v2/Git-Internals-Git-References
  - https://git-scm.com/book/en/v2/Git-Branching-Basic-Branching-and-Merging
  - https://git-scm.com/book/en/v2/Git-Branching-Rebasing
preQuestions:
  - "Repo có 10.000 file, bạn sửa đúng 1 file rồi commit. Git lưu bản sao của 10.000 file, chỉ phần diff của 1 file, hay thứ gì khác?"
  - "Bạn chạy `git branch feature` trên một repo nặng 2 GB. Git phải copy bao nhiêu dữ liệu: khoảng 2 GB, vài MB, hay khoảng 41 byte?"
---
# Git từ bên trong: blob, tree, commit và con trỏ

## Vấn đề: lưu lịch sử của cả một thư mục

**Version control system (VCS)** là phần mềm ghi lại các trạng thái của một thư mục code theo thời gian, để bạn quay lại bản cũ, xem ai sửa gì, và cho nhiều người sửa song song rồi gộp lại. Git là VCS **phân tán** (distributed): mỗi máy clone về có *toàn bộ* lịch sử, không chỉ bản mới nhất.

Nếu bạn dùng Git hằng ngày qua AI hay IDE, rất dễ coi nó là hộp đen: `add`, `commit`, `push`, gặp conflict thì hoảng. Thật ra bên dưới chỉ có **3 loại object** và **vài file text chứa con trỏ**. Hiểu hai thứ này là đoán được gần hết hành vi của Git.

## Cơ chế 1: Git là một kho key–value theo nội dung

Pro Git gọi Git là **content-addressable filesystem**: bạn đưa vào một nội dung, Git trả về một **key** là mã băm **SHA-1** (40 ký tự hex) của chính nội dung đó. Cùng nội dung ⇒ cùng key, ở mọi máy.

Cách tính key: Git ghép một **header** gồm *loại object*, dấu cách, *kích thước* (byte), một byte `\0`, rồi nối nội dung vào sau và băm SHA-1 cả chuỗi. Sau đó nội dung được nén bằng **zlib** và ghi vào `.git/objects/`, thư mục con là **2 ký tự đầu** của hash, tên file là **38 ký tự còn lại**. (Đó là cách lưu *ban đầu*, gọi là loose object. Về sau Git có thể gom nhiều object vào packfile để tiết kiệm chỗ, nhưng key không đổi.)

Bạn tự kiểm chứng được, kết quả giống hệt trên mọi máy:

```bash
echo hello | git hash-object --stdin
# ce013625030ba8dba906f756967f9e9ca394464a

printf 'blob 6\0hello\n' | shasum      # "hello\n" dài 6 byte
# ce013625030ba8dba906f756967f9e9ca394464a  -
```

Hai lệnh cho cùng một hash: `git hash-object` không làm gì bí ẩn, chỉ là SHA-1 của `"blob 6\0hello\n"`.

## Cơ chế 2: ba loại object

- **Blob**: *nội dung* một file. Blob **không chứa tên file**. Hai file khác tên nhưng giống hệt nội dung dùng chung một blob.
- **Tree**: tương ứng một *thư mục*. Mỗi dòng (entry) gồm **mode**, loại, hash và tên: `100644` file thường, `100755` file thực thi, `120000` symlink, `040000` thư mục con (một tree khác).
- **Commit**: một *snapshot*. Nó trỏ tới **một tree gốc** (toàn bộ dự án tại thời điểm đó), trỏ tới **commit cha** (parent, có thể không có, một hoặc nhiều), kèm author, committer, timestamp và message.

Xem tận mắt bằng `git cat-file` (`-t` in loại object, `-p` in nội dung). Output dưới đây là minh hoạ: hash của tree và commit phụ thuộc tên, email, thời gian của bạn.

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

**Commit là snapshot, không phải diff.** Vậy sửa 1 file trong repo 10.000 file thì sao? Git tạo **1 blob mới** cho file đó, **tree mới** cho các thư mục trên đường dẫn tới nó (vì một entry đã đổi hash), và 1 commit mới. Mọi file và thư mục còn lại giữ nguyên hash nên được **trỏ lại**, không copy. Diff mà `git log -p` hiện ra là được *tính lúc xem*, bằng cách so hai tree.

```mermaid
flowchart LR
  C2["commit B"] -->|parent| C1["commit A"]
  C1 --> T1["tree gốc v1"]
  C2 --> T2["tree gốc v2"]
  T1 --> BA["blob a.txt cũ"]
  T2 --> BA2["blob a.txt mới"]
  T1 --> S["tree src"]
  T2 --> S
```

Ở hình trên, commit B chỉ sửa `a.txt`, nên tree `src` được dùng chung.

## Cơ chế 3: branch, HEAD chỉ là con trỏ

Hash 40 ký tự khó nhớ, nên Git có **ref** (reference): một file text chứa hash, nằm trong `.git/refs/`.

- **Branch** = một file trong `.git/refs/heads/`, chứa hash của commit *mới nhất* trên nhánh đó. Pro Git: branch là "a simple pointer or reference to the head of a line of work".
- **HEAD** = file `.git/HEAD`. Thường nó là **symbolic ref**: chứa *tên* một branch chứ không chứa hash, ví dụ `ref: refs/heads/main`. Nó trả lời câu "commit tiếp theo sẽ gắn vào nhánh nào".
- **Detached HEAD**: khi bạn checkout thẳng một commit, một tag hay một remote branch, `.git/HEAD` chứa *hash* thay vì tên branch. Commit mới lúc đó không thuộc nhánh nào.
- **Tag** (lightweight) = ref trong `.git/refs/tags/`, giống branch nhưng **không bao giờ di chuyển**.

```bash
$ cat .git/HEAD
ref: refs/heads/main
$ cat .git/refs/heads/main
3854ef7def3769925a8a72ac006cf20da7aee7ca      # minh hoạ
```

Vì vậy `git branch feature` chỉ tạo một file chứa 40 ký tự hash cộng ký tự xuống dòng (41 byte), dù repo nặng bao nhiêu. Khi bạn commit trên `main`, Git ghi commit mới (parent = commit cũ) rồi **ghi đè hash trong file branch** mà HEAD đang trỏ tới. Branch "chạy theo" commit mới chỉ có vậy. (Sau `git gc` ref có thể được gom vào `.git/packed-refs`; Git 3.0 dự kiến đổi mặc định sang reftable và SHA-256 (64 ký tự hex) cho repo mới. Ý tưởng "branch = con trỏ" không đổi.)

## Gộp nhánh: merge vs rebase

Giả sử `main` và `feature` tách ra từ commit chung **base**, mỗi bên có commit riêng.

**Fast-forward.** Nếu `main` không có commit mới nào sau base, tức commit của `main` nằm trên đường lịch sử của `feature`, thì không có gì phải gộp: Git chỉ **dời con trỏ** `main` tới đầu `feature`.

**Three-way merge.** Nếu hai bên đều có commit riêng, Git so **ba snapshot**: hai đầu nhánh và **common ancestor** (tổ tiên chung gần nhất). Phần nào chỉ một bên sửa so với ancestor thì lấy bên đó. Kết quả là một **merge commit** có **hai parent**.

**Rebase.** `git rebase main` (đang đứng ở `feature`) làm khác: tìm common ancestor, lấy diff của từng commit riêng của `feature`, **reset** `feature` về đầu `main`, rồi **áp lại từng diff**, tạo ra **commit mới** (hash mới, vì parent đã khác). Snapshot cuối cùng giống hệt cách merge, chỉ có *lịch sử* khác: thẳng một đường thay vì rẽ nhánh. Commit cũ bị bỏ lại.

```mermaid
flowchart LR
  subgraph Merge
    A1["base"] --> M1["main: M"]
    A1 --> F1["feature: F"]
    M1 --> MC["merge commit, 2 parent"]
    F1 --> MC
  end
  subgraph Rebase
    A2["base"] --> M2["main: M"]
    M2 --> F2["F' mới, hash mới"]
  end
```

(Mũi tên ở hình này đi theo thời gian, ngược chiều con trỏ `parent`.)

Quy tắc vàng của Pro Git: **đừng rebase commit đã tồn tại ngoài repo của bạn mà người khác có thể đã dựa vào**. Rebase thay commit cũ bằng commit mới; người đã kéo commit cũ về sẽ có hai phiên bản của cùng một thay đổi. Rebase commit local trước khi push để dọn lịch sử thì an toàn.

## Conflict thật ra là gì

**Merge conflict** xảy ra khi trong three-way merge, **cả hai bên đều sửa cùng một vùng của cùng một file**, và sửa khác nhau. Git không đoán được nên dừng lại, không tạo merge commit, và ghi cả hai phiên bản vào file:

```text
hello
<<<<<<< HEAD
yo
=======
hi
>>>>>>> feature
```

Phần trên `=======` là bản của `HEAD` (nhánh bạn đang đứng), phần dưới là bản của nhánh đang gộp vào. Cách xử lý: sửa file thành nội dung đúng, xoá ba dòng đánh dấu, `git add` file đó (stage = đánh dấu đã giải quyết), rồi `git commit`. Rebase cũng có thể gặp conflict, ở từng commit được áp lại.

Hai bên sửa hai file khác nhau, hay hai vùng xa nhau của một file, thì **không** conflict. Conflict là chuyện của *cùng một chỗ*, không phải của *cùng một file*.

## Thử ngay (2 phút)

```bash
mkdir demo && cd demo && git init -b main
echo hello > a.txt && git add . && git commit -m first
git cat-file -p HEAD          # commit -> tree
cat .git/HEAD .git/refs/heads/main
git switch -c feature && echo hi >> a.txt && git commit -am second
git switch main && echo yo >> a.txt && git commit -am third
git merge feature             # CONFLICT: cùng sửa dòng 2 của a.txt
```

## Tóm tắt để giải thích lại

- Git lưu object theo SHA-1 của nội dung: blob (nội dung file), tree (thư mục), commit (tree gốc + parent + metadata).
- Commit là snapshot; phần không đổi được trỏ lại chứ không copy; diff được tính khi xem.
- Branch là file chứa hash; HEAD thường trỏ tới tên branch; tạo branch gần như miễn phí.
- Merge giữ lịch sử rẽ nhánh (merge commit 2 parent); rebase viết lại commit thành đường thẳng, không rebase thứ đã chia sẻ.
- Conflict = hai bên sửa khác nhau cùng một vùng so với common ancestor.

Bước tiếp theo: đưa repo lên server và làm việc nhóm qua pull request, xem [[be-011-repo-hosting-services|Repo hosting]].

## Roadmap.sh

> Version Control Systems (VCS) manage and track code changes over time, enabling efficient collaboration. Record file changes, allow reverting to previous versions, and maintain modification history. Can be centralized (Subversion) or distributed (Git, Mercurial) for collaboration and code integrity.
>
> — roadmap.sh/backend, node "Version Control Systems"

Links: https://roadmap.sh/git-github · https://www.atlassian.com/git/tutorials/what-is-version-control
