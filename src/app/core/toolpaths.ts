/** The commands that a key, a menu and a button share, each with its arguments. */
export const ToolPaths = {
  NEWER          : "artifact.newer()",
  OLDER          : "artifact.older()",
  NEWEST         : "artifact.newest()",
  EARLIER_VERSION: "artifact.step_version(dir=-1)",
  LATER_VERSION  : "artifact.step_version(dir=1)",
  DOWNLOAD       : "artifact.download()",
  OPEN_IN_BROWSER: "artifact.open_in_browser()",
  COPY_NAME      : "artifact.copy_name()",
  SHOW_IN_FOLDER : "artifact.show_in_folder()",
  FIT            : "view.fit()",
  ACTUAL_SIZE    : "view.actual_size()",
  ZOOM_IN        : "view.zoom(dir=1)",
  ZOOM_OUT       : "view.zoom(dir=-1)",
  ALL_PROJECTS   : "library.all_projects()",
  BACK           : "phone.back()",
  DETAILS        : "phone.details()",
} as const;
