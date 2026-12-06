// Tags are kept in the browser (per task id), so they never touch the files themselves.
const KEY = "library.tags.v1";

export const loadTags = () => {
  try {
    const value = JSON.parse(localStorage.getItem(KEY));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};

export const saveTags = (tags) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(tags));
  } catch {
    /* storage unavailable: tags just won't be remembered */
  }
};

export const cleanTag = (text) =>
  String(text || "")
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 24);

// Rename pattern: {name} = current name, {n} = running number, {date} = today.
export const applyRenamePattern = (name, index, { pattern, find, replace, start, pad }) => {
  let result = find ? name.split(find).join(replace || "") : name;
  const number = String(Number(start || 1) + index).padStart(Number(pad || 1), "0");
  const date = new Date().toISOString().slice(0, 10);
  result = (pattern || "{name}")
    .split("{name}").join(result)
    .split("{n}").join(number)
    .split("{date}").join(date);
  return result.trim();
};
