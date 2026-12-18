import { Context } from 'hono';
import { attachmentSourceSchema } from '../util/validationSchemas';
import { validationError, validateWithSchema } from '../util/requestValidation';

const allowedMimeTypes = [
    // Images
    'image/jpeg',           // .jpeg, .jpg
    'image/png',            // .png
    'image/gif',            // .gif
    'image/webp',           // .webp
    // 'image/svg+xml',        // .svg
    // 'image/bmp',            // .bmp
    // 'image/tiff',           // .tiff
    // // Videos
    // 'video/mp4',            // .mp4
    // 'video/quicktime',      // .mov
    // 'video/webm',           // .webm
    // // Audios
    // 'audio/mpeg',           // .mp3
    // 'audio/ogg',            // .ogg
    // 'audio/wav',            // .wav
    // Documents
    'application/pdf',      // .pdf
    'application/vnd.ms-powerpoint',    // .ppt
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',    // .pptx
    'application/msword',   // .doc
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',   // .docx
    'application/vnd.ms-excel',    // .xls
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'    // .xlsx
];

export async function uploadAttachment(c: Context) {
    const env: Env = c.env;
    const userId = c.get('userId') as string;
    const formData: FormData = await c.req.formData();
    const parsedSource = validateWithSchema(attachmentSourceSchema, formData.get('source'));
    if (!parsedSource.success) return validationError(c, parsedSource.error);

    const uploadSource = parsedSource.data;
    const file = formData.get('files[]') as File | null;

    // Make sure we have a file
    if (!file) {
        return c.text('No file provided', { status: 400 });
    }

    if (uploadSource !== 'attachments') {
        return c.text('Invalid upload source', { status: 400 });
    }

    // Deny blacklisted files
    if (!allowedMimeTypes.includes(file.type)) {
        return c.text('File type not allowed', { status: 400 });
    }

    try {
        // Create a random file name (uuidv4)
        const fileName = crypto.randomUUID();

        // Default metadata
        const metadata: AttachmentMetadata = {};

        // Image metadata
        if (file.type.split('/')[0] === 'image') {
            metadata['width'] = String(formData.get('width'));
            metadata['height'] = String(formData.get('height'));
        }

        // Upload to R2
        const R2Response = await env.R2.put(
            `${uploadSource}/${fileName}`,
            file.stream(),
            {
                httpMetadata: new Headers({ 'Content-Type': file.type }),
                customMetadata: metadata // TODO Move metadata to DB instead of R2 Custom Metadata
            }
        );

        if (R2Response == null) {
            // Upload failed
            return c.json({ message: 'Upload failed' }, { status: 500 });
        } else {
            // Upload successful, insert into DB for reference
            await env.DB.prepare(`
                INSERT INTO attachment (filename, mimetype, author_id)
                VALUES (?, ?, ?)`
            ).bind(fileName, file.type, userId).run();

            // Return filename
            return c.text(fileName, { status: 201 });
        }
    } catch (e) {
        console.log(e);
        return c.text('Internal Server Error', { status: 500 });
    }
}

export async function getAttachmentDetails(c: Context) {
    const env: Env = c.env;
    const filename = c.req.param('filename');

    if (!filename) {
        return c.text('No filename provided', { status: 400 });
    }

    try {
        // Get the object details from R2
        const R2Response = await env.R2.head(`attachments/${filename}`);

        // File doesn't exist
        if (!R2Response) {
            return new Response('Object not found', { status: 404 });
        }

        const type = R2Response.httpMetadata?.contentType || '';
        // Extract custom metadata from the response headers
        const metadata = R2Response.customMetadata;

        // Return the metadata
        return c.json({ type, metadata }, { status: 200 });
    } catch (e) {
        console.log(e);
        return c.text('Internal Server Error', { status: 500 });
    }
}

export async function deleteAttachment(c: Context) {
    const env: Env = c.env;
    const userId = c.get('userId') as string;

    // Check if user is authenticated
    if (!userId) return c.text('Unauthorized', { status: 403 });

    const filename = c.req.param('filename');

    if (!filename) {
        return c.text('No filename provided', { status: 400 });
    }

    try {
        // Get attachment details
        const attachmentAuthor = await env.DB.prepare(`
            SELECT author_id
            FROM attachment
            WHERE filename = ?
        `).bind(filename).first<AttachmentRow>();

        // Check if attachment exists and if the user is the author
        if (!attachmentAuthor) {
            return c.text('Attachment not found', { status: 404 });
        } else if (attachmentAuthor.author_id !== userId) {
            return c.text('Unauthorized', { status: 403 });
        }

        // Delete from R2
        await env.R2.delete(`attachments/${filename}`);
        // Delete from DB
        await env.DB.prepare(`
            DELETE
            FROM attachment
            WHERE filename = ?
        `).bind(filename).run();

        return c.text('Attachment deleted', { status: 200 });
    } catch (e) {
        console.log(e);
        return c.text('Internal Server Error', { status: 500 });
    }
}

const allowedPFPMimeTypes = [
    'image/jpeg',           // .jpeg, .jpg
    'image/png',            // .png
    'image/gif',            // .gif
    'image/webp',           // .webp
    'image/bmp',            // .bmp
    'image/tiff'           // .tiff
];

export async function uploadIcon(c: Context) {
    const env: Env = c.env;
    const userId = c.get('userId') as string;
    const isAnonymous = c.get('isAnonymous') as number;
    const formData: FormData = await c.req.formData();
    const parsedSource = validateWithSchema(attachmentSourceSchema, formData.get('source'));
    if (!parsedSource.success) return validationError(c, parsedSource.error);

    const source = parsedSource.data;
    const file = (formData.get('file') || formData.get('files[]')) as File | null;

    // Make sure we have a valid user
    if (!userId || isAnonymous) return c.text('Unauthorized', { status: 401 });

    // Make sure we have a file
    if (!file) return c.text('No file provided', { status: 400 });

    if (!['icon', 'pfp'].includes(source)) return c.text('Invalid source provided', { status: 400 });

    // Deny blacklisted files
    if (!allowedPFPMimeTypes.includes(file.type)) {
        return c.text('File type not allowed', { status: 400 });
    }

    const fileBuffer: ArrayBuffer = await file.arrayBuffer();

    try {
        // Create a random file name (uuidv4)
        const fileName = crypto.randomUUID();

        // Upload to R2
        const R2Response = await env.R2.put(
            `${source}/${fileName}`,
            fileBuffer
        );

        if (R2Response == null) {
            // Upload failed
            return c.json({ message: 'Upload failed' }, { status: 500 });
        } else {
            if (source === 'pfp') {
                await env.DB.prepare(`
                    UPDATE user
                    SET pfp = ?
                    WHERE id = ?`
                ).bind(fileName, userId).run();
            }

            // Return filename
            return c.text(fileName, { status: 201 });
        }
    } catch (e) {
        console.log(e);
        return c.text('Internal Server Error', { status: 500 });
    }
}
