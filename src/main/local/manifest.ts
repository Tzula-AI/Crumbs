export interface ModelFile {
  name: string
  url: string
  bytes: number
  sha256: string
}

const host = 'https://huggingface.co'
const siglip = `${host}/Xenova/siglip-base-patch16-224/resolve/4649052661e53c7000355844105f8a1792088239`
const textFinder = `${host}/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d`
const textReader = `${host}/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx/resolve/89d3a50e2c27e2e7cceeab0e944c25c807d5db4f`

export const modelVersions = { look: 'siglip-base-224-q4/ppocr5-latin/1', words: 'ppocr5-latin/1', parts: 'siglip-base-224-q4/parts-900/1' }

export const modelFiles: readonly ModelFile[] = [
  {
    name: 'pictures.onnx',
    url: `${siglip}/onnx/vision_model_q4.onnx`,
    bytes: 63_262_114,
    sha256: 'ffb4672d02e3e5995f1cb3bf7308c459017014b11a4b129b2762c6872ffb2524'
  },
  {
    name: 'words.onnx',
    url: `${siglip}/onnx/text_model_quantized.onnx`,
    bytes: 111_475_220,
    sha256: 'ad0329b1f35acc66d8953ff2559ce358da8eb0a7011794cf951523d63a4dbce2'
  },
  {
    name: 'tokenizer.json',
    url: `${siglip}/tokenizer.json`,
    bytes: 2_398_744,
    sha256: '4a17c975210be5ab4c36b47d8dae4eefb866dbfb1e676e394aad85dc30a3ae08'
  },
  {
    name: 'find-text.onnx',
    url: `${textFinder}/inference.onnx`,
    bytes: 4_826_518,
    sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d'
  },
  {
    name: 'read-text.onnx',
    url: `${textReader}/inference.onnx`,
    bytes: 8_042_023,
    sha256: '7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498'
  },
  {
    name: 'read-text.yml',
    url: `${textReader}/inference.yml`,
    bytes: 6_817,
    sha256: '0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84'
  }
]
