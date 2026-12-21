import { ToolOp } from "path.ux";

import { CopyNameOp, DownloadOp, OpenInBrowserOp, ShowInFolderOp } from "./file_ops";
import {
  AllProjectsOp,
  NewerOp,
  NewestOp,
  OlderOp,
  OpenArtifactOp,
  ShowProjectOp,
  ShowVersionOp,
  StepVersionOp,
} from "./open_ops";
import { BackOp, DetailsOp } from "./phone_ops";
import { ActualSizeOp, DragViewOp, FitOp, ZoomOp } from "./view_ops";

/** Every command of the viewer. */
export const viewerOps = [
  OpenArtifactOp,
  NewerOp,
  OlderOp,
  NewestOp,
  ShowVersionOp,
  StepVersionOp,
  ShowProjectOp,
  AllProjectsOp,
  DownloadOp,
  OpenInBrowserOp,
  CopyNameOp,
  ShowInFolderOp,
  ZoomOp,
  FitOp,
  ActualSizeOp,
  DragViewOp,
  BackOp,
  DetailsOp,
];

for (const cls of viewerOps) {
  ToolOp.register(cls as unknown as Parameters<typeof ToolOp.register>[0]);
}
