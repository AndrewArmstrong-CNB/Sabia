/** A Sabiá bundle: `.nge` is an export, `.sabia` a whole project. */
export const isBundlePath = (path: string): boolean => /\.(nge|sabia)$/i.test(path);

/** Only an export carries the NGE badge; a project is shown like any other song. */
export const isExportPath = (path: string): boolean => /\.nge$/i.test(path);
