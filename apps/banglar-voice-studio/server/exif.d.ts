declare module 'exif-reader' {
  interface ExifTagRecord {
    [key: string]: unknown;
  }
  interface ExifParsed {
    Image?: ExifTagRecord;
    Photo?: ExifTagRecord;
    GPSInfo?: ExifTagRecord;
    [key: string]: ExifTagRecord | undefined;
  }
  export default function exifReader(buffer: Buffer): ExifParsed;
}
