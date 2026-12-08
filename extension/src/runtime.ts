export async function sendExtensionMessage<T>(message: unknown): Promise<T> {
  const reloadMessage = 'Tiện ích đã mất kết nối. Hãy tải lại trang Shopee rồi thử lại.';
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.id || typeof runtime.sendMessage !== 'function') throw Error(reloadMessage);
  try {
    return await runtime.sendMessage(message) as T;
  } catch (error) {
    if (!globalThis.chrome?.runtime?.id ||
      (error instanceof Error && /extension context invalidated|receiving end does not exist/i.test(error.message))) {
      throw Error(reloadMessage);
    }
    throw error;
  }
}
