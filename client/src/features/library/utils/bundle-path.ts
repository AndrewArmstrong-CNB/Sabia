/** A Sabiá bundle: `.nge` is an export, `.sabia` a whole project. */
export const isBundlePath = (path: string): boolean => /\.(nge|sabia)$/i.test(path);

export const isProjectPath = (path: string): boolean => /\.sabia$/i.test(path);
