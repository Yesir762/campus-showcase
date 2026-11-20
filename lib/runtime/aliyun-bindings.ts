import { FileBucket } from "./file-bucket";
import { openCampusDatabase, type CampusDatabase } from "./sqlite.mjs";

let database: CampusDatabase | undefined;
let bucket: FileBucket | undefined;

function dataDirectory() {
  const directory = process.env.CAMPUS_DATA_DIR;
  if (!directory?.startsWith("/")) throw new Error("CAMPUS_DATA_DIR must be an absolute path");
  return directory;
}

export const env = {
  get DB() { return database ??= openCampusDatabase(dataDirectory()); },
  get BUCKET() { return bucket ??= new FileBucket(dataDirectory()); },
  get ADMIN_SETUP_TOKEN() { return process.env.ADMIN_SETUP_TOKEN; },
  get CONVERTER_TOKEN() { return process.env.CONVERTER_TOKEN; },
  get CONVERSION_TIMEOUT_MS() { return process.env.CONVERSION_TIMEOUT_MS; },
  get MAX_SOURCE_BYTES() { return process.env.MAX_SOURCE_BYTES; },
};
