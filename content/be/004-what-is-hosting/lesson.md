---
id: be-004-what-is-hosting
domain: be
title: "Hosting: \"deploy lên server\" thật ra là đặt code ở đâu"
order: 4
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Howto/Web_mechanics/What_is_a_web_server
  - https://aws.amazon.com/what-is/web-hosting/
  - https://aws.amazon.com/what-is/hypervisor/
  - https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-145.pdf
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/dedicated-hosts-overview.html
  - https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html
  - https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
preQuestions:
  - "Bạn thuê một VPS 2 vCPU. Đêm đó một khách hàng khác của nhà cung cấp chạy job nặng trên *cùng máy vật lý*. Họ có đọc được file trên VPS của bạn không? Server của bạn có thể chậm đi không?"
  - "API của bạn 2 giờ sáng gần như không ai gọi, 8 giờ tối thì gấp 50 lần. Thuê 1 VPS chạy 24/7 hay dùng serverless thì trả ít tiền hơn, và phải đánh đổi gì?"
---
# Hosting: "deploy lên server" thật ra là đặt code ở đâu

## Vấn đề: laptop của bạn không phải server tốt

Về kỹ thuật, laptop của bạn chạy được web server: mở một process lắng nghe một **port**, trả HTTP response. Nhưng một server cho người dùng thật cần:

- **luôn bật** và luôn nối mạng;
- một **địa chỉ IP công cộng ổn định**, để DNS trỏ vào (xem [[be-005-dns|DNS]]);
- điện, làm mát, cáp mạng dự phòng, người thay ổ cứng hỏng.

**Hosting** là thuê những thứ đó từ người khác. Các kiểu hosting khác nhau ở một câu hỏi: **bạn tự lo tới tầng nào, nhà cung cấp lo tầng nào**.

## "Server" vật lý là gì

Một **server** (theo nghĩa phần cứng) là một máy tính bình thường về bản chất: CPU, RAM, ổ đĩa, card mạng. Nó được tối ưu cho chạy liên tục, không có màn hình, đặt trong **rack** của một **datacenter**: toà nhà có điện dự phòng, điều hoà, và đường mạng lớn nối thẳng vào các ISP (xem [[be-002-how-does-the-internet-work|bài Internet]]).

**Web server** theo nghĩa phần mềm là chương trình hiểu HTTP (Nginx, Apache, hay chính app Node/Go/Java của bạn) chạy trên máy đó. Xem [[be-031-web-servers|Web servers]].

## "Deploy" về mặt vật lý là gì

Bỏ qua mọi công cụ, deploy luôn gồm bốn việc:

1. **Đưa artifact lên máy**: file HTML, file `.jar`, binary Go, hay container image ([[be-067-containerization|containerization]]).
2. **Chạy một process** từ artifact đó, lắng nghe một port (vd 8080). Có thêm một trình giám sát (systemd, container runtime) để khởi động lại khi nó chết.
3. **Mở đường cho traffic**: firewall cho phép port, thường có reverse proxy hoặc load balancer nhận port 443 rồi chuyển vào.
4. **Trỏ tên vào**: bản ghi DNS trỏ tới IP của máy hoặc của load balancer.

Các kiểu hosting dưới đây khác nhau ở chỗ **bạn tự làm bao nhiêu bước** trong số đó.

Thử "deploy" ngay trên máy bạn để thấy bản chất (output mang tính minh hoạ):

```bash
mkdir site && cd site && echo '<h1>Xin chao</h1>' > index.html
python3 -m http.server 8000 &     # bước 2: một process lắng nghe port 8000
lsof -nP -iTCP:8000 -sTCP:LISTEN  # thấy process python đang LISTEN trên *:8000
curl -i http://localhost:8000/    # HTTP/1.0 200 OK ... <h1>Xin chao</h1>
```

Thứ duy nhất còn thiếu để thành "website trên Internet" là một máy luôn bật, có public IP, và DNS trỏ vào. Đó là thứ bạn đi thuê.

## Các kiểu hosting, từ "thuê chung" đến "không thấy server"

**Shared hosting**: nhiều website của nhiều khách nằm chung **một server và một hệ điều hành**, mỗi khách một thư mục và một tài khoản. Rẻ nhất, nhà cung cấp lo hết. Đổi lại: bạn không có quyền root, không cài phần mềm tuỳ ý, và site khác trên cùng máy có traffic đột biến thì site bạn chậm theo (**noisy neighbor**).

**VPS** (Virtual Private Server): một máy vật lý được chia thành nhiều **máy ảo** (VM) bằng **hypervisor**, phần mềm đứng giữa phần cứng và các hệ điều hành khách, cấp CPU/RAM cho từng VM và **cách ly** chúng với nhau. Bạn có hệ điều hành riêng, quyền root, tự cài mọi thứ. Trả lời pre-question đầu: khách khác **không đọc được** dữ liệu VM của bạn (cách ly bởi hypervisor; trừ lỗ hổng hiếm kiểu side-channel, trên thực tế coi như cách ly), nhưng vẫn **dùng chung phần cứng vật lý**, nên mức độ ảnh hưởng hiệu năng phụ thuộc cách nhà cung cấp cấp tài nguyên (tuỳ nhà cung cấp và gói). Đổi lại quyền root là trách nhiệm: vá OS, cấu hình firewall, backup là việc của bạn.

**Dedicated server**: thuê nguyên **một máy vật lý** chỉ cho mình. Không có hàng xóm, kiểm soát tối đa (một số phần mềm tính license theo socket/core vật lý cần đúng điều này; AWS gọi là Dedicated Host). Đắt, và bạn tự vận hành gần như mọi thứ.

**Cloud (IaaS)**: về bản chất vẫn là VM (như AWS EC2), nhưng theo định nghĩa của NIST, cloud có thêm: **tự phục vụ theo nhu cầu** (tạo máy bằng API, không cần gọi ai), **co giãn nhanh** (thêm/bớt máy theo tải, có thể tự động), **đo lường mức dùng** (measured service, cơ sở để tính tiền theo mức dùng). Bạn vẫn quản lý OS và ứng dụng; nhà cung cấp quản lý hạ tầng bên dưới.

**PaaS** (Platform as a Service, vd Heroku, Google App Engine): theo NIST, bạn chỉ deploy **ứng dụng** dùng ngôn ngữ và công cụ nền tảng hỗ trợ; **không quản lý** server, OS hay storage. Thường chỉ cần `git push` hoặc đẩy một container image; bước 1–4 ở trên nền tảng làm hết.

**Serverless / FaaS** (vd AWS Lambda): bạn chỉ đưa lên **một hàm**, nền tảng chạy nó khi có sự kiện (một HTTP request, một message). Vẫn có server, chỉ là bạn không thấy. Cơ chế (theo tài liệu Lambda):

- Lần gọi đầu, nền tảng tạo một **execution environment**: tải code, khởi động runtime, chạy code khởi tạo. Đó là **cold start**, cộng thêm độ trễ (AWS ghi từ dưới 100 ms tới hơn 1 giây).
- Gọi xong, environment bị **đóng băng** và có thể được dùng lại cho lần sau (**warm start**), nhưng có thể bị huỷ bất cứ lúc nào, nên không được **dựa vào** state trong bộ nhớ (cache kết nối DB ngoài handler để tái dùng thì được, AWS còn khuyên làm vậy, nhưng code phải chịu được việc nó biến mất).
- Mỗi lần gọi có giới hạn thời gian chạy (Lambda: tối đa 30 phút, tại thời điểm viết); không ai gọi thì không chạy và không tốn phí tính toán.

Chi tiết ở [[be-076-serverless|Serverless]].

```mermaid
flowchart LR
  A["Shared"] --> B["VPS / Cloud VM"]
  B --> C["Dedicated"]
  B -.-> D["PaaS"]
  D -.-> E["Serverless"]
```

Đọc hình: đi theo mũi tên liền là **tăng quyền kiểm soát** (và trách nhiệm vận hành); đi từ VM theo mũi tên nét đứt là **bớt việc vận hành** nhưng chịu khuôn của nền tảng.

## Đánh đổi

| | Bạn quản lý | Chi phí | Hợp với |
|---|---|---|---|
| Shared | chỉ file website | rất thấp, cố định | blog, site tĩnh nhỏ |
| VPS / cloud VM | OS + mọi thứ trên đó | trả theo máy, chạy 24/7 | app cần cấu hình riêng, traffic đều |
| Dedicated | gần như tất cả | cao | tải nặng ổn định, license theo phần cứng, yêu cầu tuân thủ |
| PaaS | code + cấu hình | thường cao hơn VM cùng cấu hình (tuỳ nhà cung cấp), đổi lại ít việc vận hành | team nhỏ muốn ship nhanh |
| Serverless | chỉ hàm | theo số lần gọi và thời gian chạy | traffic thất thường, job theo sự kiện |

Pre-question thứ hai: traffic lệch nhau 50 lần giữa giờ thấp và cao điểm là kịch bản serverless có lợi, vì giờ vắng gần như không tốn tiền, còn VPS phải được chọn đủ lớn cho cao điểm và trả tiền cả lúc rảnh. Cái giá là cold start, giới hạn thời gian chạy, không dựa được vào state trong process, và phụ thuộc nền tảng. Khi traffic cao và đều suốt ngày, VM chạy liên tục thường lại rẻ hơn.

## Tóm tắt để giải thích lại

- Server là máy tính luôn bật, có public IP, đặt trong datacenter.
- Deploy = đưa artifact lên, chạy process lắng nghe port, mở đường cho traffic, trỏ DNS.
- Shared → VPS → dedicated: tăng dần kiểm soát và trách nhiệm. VPS cách ly bằng hypervisor nhưng chung phần cứng.
- Cloud thêm tự phục vụ, co giãn, trả theo mức dùng; PaaS chỉ nhận app; serverless chỉ nhận hàm, đổi lấy cold start và giới hạn thời gian chạy.

## Roadmap.sh

> Hosting provides server space and resources for storing and delivering websites over the internet. Types include shared hosting, VPS, dedicated hosting, and cloud hosting with scalable resources. Services include infrastructure, domain registration, security, and technical support for reliable website availability.
>
> — roadmap.sh, Backend Developer roadmap
