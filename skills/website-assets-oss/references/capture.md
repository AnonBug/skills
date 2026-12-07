# 资源核实与清单协议

## 先核实页面实际加载了什么

以用户给出的页面为入口，识别其 iframe、播放器或模型供应商。用允许的浏览器工具正常播放、进入模型模式、切换几个必要的区域，再看 Network 中的模型、全景、配置和贴图。保留模式、文件名、状态码、时间与字节数等证据。

- `available` 是源清单的声明；HTTP 200 才证明本次地址成功返回。HTTP 403 也可能是短期地址失效，不能直接推断文件不存在或永远无法取得。
- 只在正常打开页面后取得的新地址上重试。持续 401/403、要求额外权限、DRM 等情况记录为受限，不猜参数、签名或账号凭据。
- 浏览器成功、命令行失败时，核对重定向、Referer、Content-Encoding、短期地址和实际响应体。现有 HAR 若确实含成功响应体，可通过当前工具支持的导出方式保存，再做同样的格式与哈希核验；不能把空 HAR/失败响应说成已抓到素材。附带的 `har-plan` 只导入地址，不自动解码 HAR 响应体。
- DevTools 的传输大小可能包含压缩，文件大小以解压后的完整资源字节为准。不能把 206 的一个视频片段当成完整文件，或用 Content-Length 推断未知压缩资源的解码大小。
- HAR、预加载 JSON、网页源码都可能带 Cookie、查询签名或账号信息。即使导出的是 sanitized HAR，也仍留在本地任务目录；不提交 Git、不上传公开 bucket，也不上传 ChatGPT 云端。

保留可复用的来源页面、作者和许可说明，避免只保留很快失效的 CDN 链接。记录“未知”即可，不把研究/测试自动描述成已获商用或再分发许可。

## 依赖完整性

| 类型 | 至少核对 |
| --- | --- |
| glTF / GLB | glTF 的 buffers/images URI、外部贴图、压缩扩展；GLB 也可能有外部依赖。保持相对目录或同步改 URI。 |
| 传统 mesh | 几何、材质、贴图、单位、轴向、法线、UV、索引范围；仅拿 OBJ 或 DAM 未必能显示正确颜色。 |
| 3DGS / 分块场景 | 场景清单、每层/分块、SH/颜色、尺度和旋转参数；先辨认格式，再使用对应解析器。 |
| 全景漫游 | 六面/等距柱状图、每档分辨率、拼接方向、机位位姿、相邻关系、热点和地图配置。 |
| krpano / Marzipano / Pannellum 等 | 以实际 XML/JSON 中的 image/levels/tiles/cube-face 模板枚举，不靠猜测目录或把某一引擎套到所有站点。 |
| 普通视频 | 完整容器、实际时长/尺寸；可用 ffprobe 检查。MP4 不等于 360 视频，需要核对投影和立体布局。 |
| HLS / DASH | 清单、所选音视频轨和片段；使用环境允许的 ffmpeg/下载工具处理。附带下载器不是分片合并器，也不处理 DRM。 |

`har-plan` 为避免同名覆盖会给路径加请求哈希。这个布局不能直接代替 glTF、网页或播放器引用的相对目录。需要接入时，整理清单的 `path` 或改好所有依赖引用，再下载/校验；不要只移动文件却留下旧引用。

采样验证后按所需范围扩展清单。没有证据的高精档、不可见区域、未加载分块应明确列为未知，不能由当前抓包范围推断“全部”。

## manifest.json（本地私有）

```json
{
  "version": 1,
  "source": {
    "pageUrl": "https://example.org/view/scene",
    "provider": "custom",
    "id": "scene-a",
    "author": "unknown",
    "license": "unknown"
  },
  "scope": "selected-scene-assets",
  "allowedHosts": ["cdn.example.org"],
  "assets": [
    {
      "id": "scene-mesh",
      "path": "models/scene.glb",
      "kind": "model",
      "url": "https://cdn.example.org/assets/scene.glb",
      "contentType": "model/gltf-binary"
    }
  ],
  "omitted": [{"id": "higher-detail", "reason": "source-locked"}]
}
```

- `id` 和 `path` 稳定、唯一；路径相对 `$JOB_DIR/files/`，不含 `..`、隐藏路径、绝对路径或反斜杠，大小写不同的同名文件也拒绝。
- `allowedHosts` 是精确的 `host[:port]`。重定向也必须位于已核实清单里，不自动跟随到陌生域名。
- `expectedBytes`、`sha256` 可选，只填已知可信值；下载后生成的 SHA256 不能反过来说成源站提供的哈希。
- 默认以完整 URL 判断是否同一个下载任务。只有来源明确使用不可变资源身份时才提供 `identity`，例如 Matterport UUID 文件的 origin + pathname。不要随意去掉决定内容的 query 参数。
- `local: true` 用于本地生成的衍生文件，必须有 `sha256`，不能同时有 `url`。`requires` 是依赖 asset ID 数组；依赖缺失时不进入可上传清单。
- `availability: "listed-available"` 和 `observed` 仅作证据。下载器仍实际检查响应，不把声明当成功。

确有必要使用已授权会话请求头时，用单独的本地私有文件：

```json
{
  "cdn.example.org": {"Referer": "https://example.org/"}
}
```

通过 `download --headers private-headers.json` 使用。按主机分别配置；跨主机重定向不继承上一主机的请求头。凭据由当前环境正常授权取得，技能不读取浏览器数据库、不携带其他电脑的凭据。

## 脚本输出与边界

- `manifest.json`：来源与当前下载地址；私有，签名过期可更新。
- `files/`：原始素材和明确登记的衍生文件；不保存运行脚本或 HAR。
- `download-report.json`：逐文件状态、源身份摘要、字节数、SHA256、失败原因；每批可续跑。连续三次同主机失败后暂停该主机剩余请求，避免整批无效重试。
- `asset-index.json`：重新校验后生成的可公开索引，只保留来源页面的 origin/path、来源 ID、已验证文件、缺失与排除项。URL 查询参数不进入索引；若公开页靠 query 标识资源，将非敏感 ID 明确写在 `source.id`。
- `upload-plan.json`：本地上传计划，含当前机器路径和命令参数，不公开。

`download` 返回码 2 表示本次选择有失败；`verify` 返回码 2 表示有未验证项。`oss-plan` 默认拒绝不完整清单；明确接受已知缺失范围后可加 `--allow-partial`。`complete` 仅指**清单内所选素材**，排除项仍然排除，不代表整个源网站已完整下载。

脚本流式下载和计算哈希，最多八个并发，默认四个；三次尝试包括首次请求。对 401/403 不重试，对 429、服务故障和短暂网络错误有限重试。大视频下载超出默认五分钟超时、特殊容器、分片视频或像素级质量检查，改用合适的专用工具并将结果按协议登记，不夸大脚本支持范围。

本机断网测试使用临时 HTTP 服务；不需要任何真实素材、浏览器凭据或 OSS 权限。
