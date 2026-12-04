import axios from 'axios'
import axiosRetry from 'axios-retry'

const apiBaseUrl = import.meta.env.VITE_API_URL

if (!apiBaseUrl) {
  console.error('VITE_API_URL belum dikonfigurasi.')
}

export const apiClient = axios.create({
  baseURL: apiBaseUrl,
  timeout: 10_000,
  headers: { Accept: 'application/json' },
})

axiosRetry(apiClient, {
  retries: 2,
  retryDelay: axiosRetry.exponentialDelay,
  // Retry hanya request aman (GET/HEAD) pada gangguan jaringan atau server.
  // Request POST tidak diulang otomatis agar aksi tidak terduplikasi.
  retryCondition: (error) => axiosRetry.isNetworkOrIdempotentRequestError(error),
})

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail
    const serverMessage = error.response?.data?.message ?? error.response?.data?.msg

    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item: unknown) => {
          if (typeof item === 'string') return item
          if (item && typeof item === 'object' && 'msg' in item) return String(item.msg)
          return ''
        })
        .filter(Boolean)
      if (messages.length) return messages.join(', ')
    }
    if (detail && typeof detail === 'object' && 'message' in detail) {
      return String(detail.message)
    }
    if (typeof serverMessage === 'string') return serverMessage
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return 'Permintaan ke server melewati batas waktu. Coba lagi.'
    }
    if (!error.response) {
      return 'Server API tidak dapat dijangkau. Periksa koneksi dan alamat API.'
    }
    if (error.response.status >= 500) {
      return 'Server mengalami gangguan. Coba lagi beberapa saat.'
    }
    if (error.response.status === 404) return 'Endpoint API tidak ditemukan.'
    return `Permintaan gagal (HTTP ${error.response.status}).`
  }

  if (error instanceof Error && error.message) return error.message
  return fallback
}
