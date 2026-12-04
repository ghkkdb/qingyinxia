export async function request(action, data = {}) {
  const response = await chrome.runtime.sendMessage({ target: 'background', action, ...data });
  if (!response?.ok) throw new Error(response?.error || '轻音匣暂时不可用，请重新打开扩展。');
  return response.data;
}
