import { handleApiRequest } from '../../shared/api-handler';

export async function onRequest(context: {
  request: Request;
  env: Record<string, string>;
  params: Record<string, string>;
  waitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> {
  return handleApiRequest(context.request, context.env, {
    runtime: 'edgeone',
    ...(typeof context.waitUntil === 'function' ? { waitUntil: context.waitUntil.bind(context) } : {}),
  });
}
