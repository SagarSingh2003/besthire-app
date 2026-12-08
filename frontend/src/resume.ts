import { candidateApi } from './api/endpoints';

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

/**
 * Uploads a resume PDF: the browser PUTs straight to storage when the bucket
 * allows it, and falls back to the API (which stores the bytes) otherwise -
 * e.g. when the S3 bucket has no CORS configuration.
 */
export async function uploadResumePdf(file: File): Promise<{ fileName: string | null }> {
  try {
    const upload = await candidateApi.resumeUploadUrl({
      fileName: file.name,
      contentType: file.type,
      size: file.size,
    });
    const put = await fetch(upload.uploadUrl, {
      method: 'PUT',
      headers: upload.headers,
      body: file,
    });
    if (!put.ok) throw new Error('Direct upload failed');
    const { resume } = await candidateApi.resumeComplete(upload.objectKey, file.name);
    return resume;
  } catch {
    // Storage blocked the browser (e.g. no bucket CORS) - let the API store it.
    const proxied = await candidateApi.resumeUpload(file);
    return proxied.resume;
  }
}
