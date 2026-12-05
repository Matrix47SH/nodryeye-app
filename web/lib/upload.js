/**
 * 网页端文件上传（分片）
 *
 * 为什么分片：云开发 HTTP 访问服务请求体上限约 100KB，
 * 一次 base64 直传图片必然 413。这里把文件切成 48KB 小片逐片上传，
 * 最后由云函数合并写入云存储，返回 cloud:// 文件 ID。
 *
 * 用法：
 *   const { fileId, tempUrl } = await uploadFile(file, (done, total) => …)
 */
import { api } from './api.js'

/** 与 _shared/file-upload.js 的 CHUNK_BIN_MAX 保持一致 */
const CHUNK_BIN = 48 * 1024

/** Blob → base64（去掉 data:...;base64, 前缀） */
function sliceToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(blob)
  })
}

/**
 * 上传单个文件
 *
 * @param {File} file 浏览器文件对象
 * @param {(done: number, total: number) => void} [onProgress] 进度回调（按分片）
 * @returns {Promise<{fileId: string, tempUrl: string, filename: string, size: number}>}
 */
export async function uploadFile(file, onProgress) {
  if (!file) throw new Error('请选择文件')

  const init = await api.uploadInit({
    filename: file.name,
    mime: file.type || 'application/octet-stream',
    size: file.size,
  })

  const { uploadId, chunkSize, chunkCount } = init
  for (let i = 0; i < chunkCount; i += 1) {
    const start = i * chunkSize
    const end = Math.min(file.size, start + chunkSize)
    const data = await sliceToBase64(file.slice(start, end))
    await api.uploadChunk({ uploadId, index: i, data })
    if (onProgress) onProgress(i + 1, chunkCount)
  }

  return api.uploadComplete(uploadId)
}

/**
 * 打开文件选择器并上传（表单「选择文件上传」按钮用）
 *
 * 注意：用户取消选择时浏览器不会派发 change 事件，
 * 返回的 Promise 会保持 pending —— 调用方把它当「没选」即可，不影响按钮复用。
 *
 * @param {object} [options]
 * @param {string} [options.accept] 文件类型过滤，如 'image/*,application/pdf'
 * @param {(text: string) => void} [options.onStatus] 状态回调（进度 / 失败原因）
 */
export function chooseAndUpload({ accept, onStatus } = {}) {
  return new Promise((resolve, reject) => {
    const picker = document.createElement('input')
    picker.type = 'file'
    if (accept) picker.accept = accept

    picker.addEventListener('change', async () => {
      const file = picker.files && picker.files[0]
      if (!file) {
        reject(new Error('未选择文件'))
        return
      }
      try {
        const result = await uploadFile(file, (done, total) => {
          if (onStatus) onStatus(`上传中 ${done}/${total}`)
        })
        if (onStatus) onStatus(`已上传：${result.filename || file.name}`)
        resolve(result)
      } catch (err) {
        if (onStatus) onStatus(`上传失败：${err.message}`)
        reject(err)
      }
    })

    picker.click()
  })
}
