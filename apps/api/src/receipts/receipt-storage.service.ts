import { randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

@Injectable()
export class ReceiptStorageService implements OnModuleInit {
  private readonly client: S3Client;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.client = new S3Client({
      endpoint: config.S3_ENDPOINT,
      region: config.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: config.S3_ACCESS_KEY, secretAccessKey: config.S3_SECRET_KEY },
    });
  }

  async onModuleInit(): Promise<void> {
    if (this.config.NODE_ENV === 'test' || this.config.NODE_ENV === 'development') {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: this.config.S3_BUCKET }));
      } catch {
        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.config.S3_BUCKET }));
        } catch {
          // Another local/test process may have created the bucket concurrently.
        }
      }
    }
  }

  createObjectKey(): string {
    return `receipts/${new Date().toISOString().slice(0, 10)}/${randomUUID()}`;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.S3_BUCKET, Key: key }));
  }

  async get(key: string): Promise<{ body: Buffer; contentType?: string }> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.S3_BUCKET, Key: key }),
    );
    if (!result.Body) throw new Error('S3 object body is empty');
    return {
      body: Buffer.from(await result.Body.transformToByteArray()),
      ...(result.ContentType ? { contentType: result.ContentType } : {}),
    };
  }
}
