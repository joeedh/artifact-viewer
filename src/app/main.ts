import "./app.css";
import { start } from "./app";

// path.ux draws some text on canvases, which do not draw again when a font arrives. A font that
// fails to load leaves the system's, and the viewer starts all the same
const weights = ["450", "650"].map((weight) => document.fonts.load(`${weight} 13px Archivo`));
void Promise.allSettled(weights).then(start);
