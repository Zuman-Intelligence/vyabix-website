// Vyabix: improves or makes one video in the background. Started only by image-out.mjs. Separate from image-work.mjs, because it carries the video program.
import { Stop } from "../lib/image-maker.mjs";
import { work } from "../lib/maker-work.mjs";
import { makeVideo } from "../lib/video-maker.mjs";

// The video program (ffmpeg) is a plain file, so Netlify has to be told to take it along.
export const config = { path: "/video-work", method: "POST", background: true, externalNodeModules: ["ffmpeg-static"], includedFiles: ["../../node_modules/ffmpeg-static/ffmpeg"] };

export default (req) => work(req, Stop, "Video", (job) => makeVideo(job, process.env));
