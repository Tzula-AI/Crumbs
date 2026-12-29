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

export const modelVersions = { look: 'siglip-base-224-q4/ppocr5-latin/1', words: 'ppocr5-latin/1', parts: 'siglip-base-224-q4/parts-900/1', text: 'mdbr-leaf-ir-q8-256/1', sound: 'clap-htsat-unfused-q8/moonshine-base-q4/1' }

const sounds = `${host}/Xenova/clap-htsat-unfused/resolve/c28f2883575e590e04d3146ff0713c2448d691ba`
const speech = `${host}/onnx-community/moonshine-base-ONNX/resolve/b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad`
const textMeaning = `${host}/MongoDB/mdbr-leaf-ir/resolve/4262131b32c3182bd06e67e92ae69d7bd66e0c5c`

export const pictureFiles: readonly ModelFile[] = [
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

export const textFiles: readonly ModelFile[] = [
  {
    name: 'meaning.onnx',
    url: `${textMeaning}/onnx/model_quantized.onnx`,
    bytes: 220_597,
    sha256: '8c08cb4ecc00bad721b117a85738c537ceb9b85b3eedc52d9c6906fddaa55718'
  },
  {
    name: 'meaning.onnx_data',
    url: `${textMeaning}/onnx/model_quantized.onnx_data`,
    bytes: 22_954_752,
    sha256: 'e77ea96a124230e23e5bac8e26c3ffe5410154973d8635673fa0220b06c13f8b'
  },
  {
    name: 'meaning-tokenizer.json',
    url: `${textMeaning}/tokenizer.json`,
    bytes: 711_661,
    sha256: 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'
  }
]

const soundFiles: readonly ModelFile[] = [
  {
    name: 'sounds.onnx',
    url: `${sounds}/onnx/audio_model_quantized.onnx`,
    bytes: 34_301_667,
    sha256: '3fcff2c8824e7bcb83a983f2a49edab3b60cbcf4872ac70efee517355173bd1f'
  },
  {
    name: 'speech-heard.onnx',
    url: `${speech}/onnx/encoder_model_q4.onnx`,
    bytes: 24_755_792,
    sha256: '32d3ed1aa2325e38b0ec6d1d91f545d42b45ad7b1d0b1b610a1d8c131dc5d37e'
  },
  {
    name: 'speech-written.onnx',
    url: `${speech}/onnx/decoder_model_merged_int8.onnx`,
    bytes: 42_427_261,
    sha256: '45febab0347ffbe1326459e092ae20a2cfda10ca33ab018b3c299247284de61b'
  },
  {
    name: 'speech-tokenizer.json',
    url: `${speech}/tokenizer.json`,
    bytes: 3_761_754,
    sha256: '7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f'
  }
]

export const modelFiles: readonly ModelFile[] = [...pictureFiles, ...textFiles, ...soundFiles]
