import { t } from '../shared/i18n'
import { serverMessage } from './serverMessage'

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function fetchApi(path: string, init?: RequestInit, fallback?: string) {
  const response = await fetch('/api/' + path, init)
  if (response.ok) return response
  const data = await response.json().catch(() => undefined)
  const message = data?.error ? serverMessage(data.error) : fallback
  throw new ApiError(
    response.status,
    message ??
      `${t('로컬 서버에 연결할 수 없습니다.', 'Could not reach the local server.')} (${response.status})`,
  )
}

export async function request<T>(
  path: string,
  { fallback, ...init }: RequestInit & { fallback?: string } = {},
  onSuccess?: (response: Response, data: T) => void,
): Promise<T> {
  const response = await fetchApi(path, init, fallback)
  const data = await response.json().catch(() => {
    throw new Error(
      fallback ?? t('로컬 서버 응답을 읽을 수 없습니다.', 'Could not read the local server response.'),
    )
  })
  onSuccess?.(response, data)
  return data
}

export const json = (method: string, data: unknown, headers?: Record<string, string>) => ({
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(data),
})
