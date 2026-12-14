---
id: aws-104-ml-services
domain: aws
title: "AWS Machine Learning Services: Exam Essentials"
order: 104
section: "Machine Learning"
sources:
  - https://docs.aws.amazon.com/aws-certification/latest/solutions-architect-associate-03/saa-03-in-scope-services.html
  - https://docs.aws.amazon.com/rekognition/latest/dg/what-is.html
  - https://docs.aws.amazon.com/rekognition/latest/dg/moderation.html
  - https://docs.aws.amazon.com/rekognition/latest/dg/rekognition-availability-changes.html
  - https://docs.aws.amazon.com/textract/latest/dg/what-is.html
  - https://docs.aws.amazon.com/textract/latest/dg/invoices-receipts.html
  - https://docs.aws.amazon.com/comprehend/latest/dg/what-is.html
  - https://docs.aws.amazon.com/comprehend/latest/dg/comprehend-availability-change.html
  - https://docs.aws.amazon.com/comprehend/latest/dg/pii.html
  - https://docs.aws.amazon.com/macie/latest/user/what-is-macie.html
  - https://docs.aws.amazon.com/rekognition/latest/customlabels-dg/what-is.html
  - https://docs.aws.amazon.com/translate/latest/dg/how-custom-terminology.html
  - https://docs.aws.amazon.com/transcribe/latest/dg/what-is.html
  - https://docs.aws.amazon.com/transcribe/latest/dg/pii-redaction.html
  - https://docs.aws.amazon.com/transcribe/latest/dg/call-analytics.html
  - https://docs.aws.amazon.com/polly/latest/dg/what-is.html
  - https://docs.aws.amazon.com/polly/latest/dg/ssml.html
  - https://docs.aws.amazon.com/lexv2/latest/dg/what-is.html
  - https://docs.aws.amazon.com/lexv2/latest/dg/how-it-works.html
  - https://docs.aws.amazon.com/sagemaker/latest/dg/whatis.html
  - https://docs.aws.amazon.com/sagemaker/latest/dg/deploy-model.html
  - https://docs.aws.amazon.com/sagemaker/latest/dg/sms.html
  - https://docs.aws.amazon.com/kendra/latest/dg/what-is-kendra.html
preQuestions:
  - "A company wants to know whether customers sound angry in 10,000 recorded support calls stored in S3. If you build it from the general-purpose AI services, which two would you chain, and in what order?"
  - "An insurer receives scanned claim forms and needs the value next to each field label, such as \"Policy number\", as structured data. Rekognition can detect text in images. Is it the right tool?"
---
# AWS Machine Learning Services: Exam Essentials

## The problem: "add AI" without an ML team

Many SAA-C03 scenarios add one intelligent step to an ordinary architecture: flag offensive images, pull fields out of invoices, transcribe calls, answer customers with a chatbot. Training a model for each of those is slow and expensive. AWS sells two kinds of answer:

- **Pre-trained AI services.** AWS has already trained the model. You call an API with an image, a document, text or audio, and get structured results back: labels, fields, sentiment, a transcript. No ML expertise is needed.
- **Amazon SageMaker AI.** A platform for building, training and hosting **your own** models.

The exam tests **which service matches the input and the output**, and the rule that a pre-trained service beats a custom model when it does the job. The current SAA-C03 in-scope list names exactly eight ML services: **Comprehend, Lex, Polly, Rekognition, SageMaker AI, Textract, Transcribe and Translate**.

## The mechanism: classify by input → output

The reliable way to pick a service is to ask "what goes in, what comes out?"

| Input → output | Service | Typical stem |
|---|---|---|
| Image or video → labels, faces, text, unsafe content | **Rekognition** | moderate uploads, compare a selfie to an ID photo, find objects |
| Document scan or PDF → text, **forms (key-value pairs), tables** | **Textract** | invoices, receipts, ID documents, claim forms |
| Text → meaning: sentiment, entities, key phrases, language, PII | **Comprehend** | review sentiment, find PII in emails, classify tickets |
| Text → text in another language | **Translate** | localise a site, keep brand names with **custom terminology** |
| Audio → text | **Transcribe** | subtitles, call transcripts, separating speakers, **PII redaction** |
| Text → audio | **Polly** | read articles aloud, voice prompts, control speech with **SSML** |
| Conversation → intent and slots | **Lex** | chatbot or voice bot, call-centre self-service |
| Your data → your own model and endpoint | **SageMaker AI** | custom prediction, bring your own algorithm |

A few details the exam leans on:

- **Rekognition** works on images and on stored or streaming video.
  - It detects objects, scenes, faces, celebrities and text in images.
  - Its **moderation** APIs flag inappropriate or offensive content.
  - It can **compare faces**, for example a selfie against an ID photo.
  - **Rekognition Custom Labels** trains a model on **your own images** (a few hundred labelled examples, no ML expertise, AutoML does the training) to find your logos, products or machine parts. Use it when the stem says "objects specific to our business" and the built-in labels don't know them.
- **Textract** goes beyond optical character recognition (OCR). It keeps the document's **structure**: which value belongs to which label, and which cell belongs to which row. That answers the second pre-question: Rekognition's text detection returns words found in an image, not the pairing between "Policy number" and its value, so the answer is **Textract**.
- **Comprehend**'s core APIs (sentiment, entities, key phrases, PII) take **text**: it can't hear audio. Its **custom classification** and **custom entity recognition** let you train it on your own labels without leaving the managed service.
- **Lex** combines speech recognition and language understanding.
  - An **intent** is what the user wants, for example `BookAppointment`.
  - **Slots** are the details the bot must collect, such as a date or a city.
  - A **Lambda** function typically **fulfils** the intent, for example by writing the booking.
- **SageMaker AI** offers several ways to serve predictions:
  - **real-time endpoints** for interactive, low-latency requests;
  - **serverless inference** for traffic with idle gaps, where cold starts are acceptable;
  - **asynchronous inference** for large payloads, **up to 1 GB**, and long processing, **up to one hour**;
  - **batch transform** for scoring a whole dataset offline.

### Chaining services

Because each service does one conversion, real scenarios **chain** them, usually with S3 events, Lambda or Step Functions as the glue ([[aws-069-eventbridge-step-functions|Step Functions]]).

```mermaid
flowchart LR
  A["Call audio in S3"] --> T["Transcribe: speech to text"]
  T --> C["Comprehend: sentiment, entities"]
  C --> Q["Athena or QuickSight"]
  D["Scanned form in S3"] --> X["Textract: fields, tables"]
  X --> C2["Comprehend: find PII"]
  W["Article text"] --> TR["Translate"]
  TR --> P["Polly: audio"]
```

That answers the first pre-question: **Transcribe first** (audio → text), **then Comprehend** (text → sentiment). Reversing the order is impossible, because Comprehend accepts text, not audio. For contact-centre recordings specifically, **Transcribe Call Analytics** also returns per-speaker sentiment and can redact PII in one service. The general pattern, and the classic exam answer, for audio → sentiment is still Transcribe → Comprehend.

## Consequences and trade-offs

- **Least operational overhead** usually means a pre-trained service. Training a sentiment model in SageMaker AI, when Comprehend already returns sentiment, is the classic wrong answer.
- **Choose SageMaker AI** when the prediction is specific to your business, such as churn, pricing or defect detection on your own sensor data, and no AI service produces it. It is also the answer when the stem says "data scientists build and train".
- **Data protection** is built into several services: Transcribe can redact PII from transcripts, and Comprehend can detect PII in text. Don't confuse that with **Amazon Macie** ([[aws-095-inspector-macie|Inspector & Macie]]): Comprehend analyses **text you send it** (English or Spanish, in real time or as batch jobs, and redaction needs a batch job), while Macie **scans S3 buckets** across your accounts for sensitive data and bucket-security problems and raises findings. "Find PII already sitting in S3 objects" is Macie. "Extract or redact PII from text in an application or pipeline" is Comprehend, and from audio it is Transcribe redaction. Redaction in Transcribe can produce only a redacted transcript, in which case the original audio is the only full copy.
- **Customization is shallow but cheap.** Translate custom terminology, Comprehend custom classification, Rekognition custom moderation adapters and Rekognition Custom Labels adjust or extend the managed model without running training infrastructure.

## Exam era vs 2026

Older courses and questions mention services and features that have since changed.

- **Kendra** (enterprise document search) appears in older courses. It isn't on the current in-scope list, and as of 2026 it is **no longer open to new customers**. AWS points to Amazon Bedrock Knowledge Bases instead.
- **Rekognition Streaming Video** and **Bulk Image Analysis** stopped accepting new customers on **April 30, 2026**. On the exam, "camera stream → Kinesis Video Streams → Rekognition Video" is still a valid answer ([[aws-073-kinesis|Kinesis]]). As of 2026, AWS suggests processing frames with the image API.
- **Comprehend** topic modeling, event detection and prompt safety classification are **no longer available to new customers**. Sentiment, entities, PII and language detection continue.
- **SageMaker Ground Truth** (human data labeling) is **no longer open to new customers**. Older questions may still offer it for "label training data".
- **SageMaker** is now named **SageMaker AI**. **Amazon Bedrock** (generative AI) is **not** on the SAA-C03 in-scope list, so don't expect it as an exam answer.

## Worked scenario: redacting and scoring call-centre audio

A support centre drops each call recording into `s3://calls/raw/`. It needs transcripts with card numbers removed, a sentiment score per call, and a weekly report.

1. An **S3 event** invokes a Lambda function.
2. The function starts a **Transcribe** batch job with **PII redaction** and writes the redacted transcript to `s3://calls/text/`.
3. When the job completes, a second function sends the transcript text to **Comprehend** `DetectSentiment` and writes the result as JSON to `s3://calls/scores/`.
4. **Athena** queries `scores/` for the weekly report.

```bash
aws transcribe start-transcription-job --transcription-job-name call-0042 \
  --media MediaFileUri=s3://calls/raw/0042.wav --language-code en-US \
  --output-bucket-name calls --output-key text/0042.json \
  --content-redaction RedactionType=PII,RedactionOutput=redacted
```

No model is trained, and every step is a managed API call. The command is illustrative.

## Exam tips & traps

- **"Detect inappropriate or unsafe images or video"**, **"compare faces"** → **Rekognition**. **"Recognise our own logos or products, no ML expertise"** → **Rekognition Custom Labels**, not SageMaker AI.
- **"Discover PII in S3 buckets"** → **Macie**. **"PII in text or documents passed to an API"** → **Comprehend**.
- **"Extract key-value pairs / tables from scanned forms, invoices, IDs"** → **Textract**. Trap: Rekognition text detection returns words, not form structure.
- **"Sentiment / entities / PII in text"** → **Comprehend**. From **audio**, chain **Transcribe → Comprehend**.
- **"Text to lifelike speech"** → **Polly**. **"Speech to text, subtitles, redact PII in calls"** → **Transcribe**. Mnemonic: Transcribe is the ears, Polly the mouth.
- **"Chatbot or IVR that understands intents"** → **Lex**, with Lambda for fulfilment.
- **"Translate content, keep product names unchanged"** → **Translate** with custom terminology.
- **"Build and train a custom model"** → **SageMaker AI**. Async inference handles payloads up to **1 GB** and processing up to **1 hour**. Classic wrong answer: SageMaker AI when a pre-trained service already does the job.
