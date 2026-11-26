import type { MessageMap, MessageType, Request, Response } from './types';

/** Envia uma mensagem ao background e devolve `data`, ou lança Error com a mensagem do background. */
export async function send<T extends MessageType>(
  type: T,
  ...[req]: {} extends MessageMap[T]['req'] ? [MessageMap[T]['req']?] : [MessageMap[T]['req']]
): Promise<MessageMap[T]['res']> {
  const res = (await browser.runtime.sendMessage({ type, ...req } as Request<T>)) as Response<T> | undefined;
  if (!res) throw new Error('Sem resposta do background.');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
