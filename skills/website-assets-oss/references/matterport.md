# Matterport 场景适配

本适配来自阿布辛贝公开场景的实际文件，不假设所有 Matterport 场景采用同一版本。它支持公开预加载响应中的单个模型、DAM 网格、三档六面全景和 50K 贴图模板；多模型、多层、其他几何格式或新接口需要先检查响应再扩展，不能悄悄丢掉无法解析的部分。

## 先取得当前响应

正常打开指定 `show/?m=...` 页面。保存实际响应中的 `MP_PREFETCHED_MODELDATA` JSON，或包含该字段的 HTML 到任务目录。脚本只解析 JSON / `parseJSON("...")` 中的 JSON 字符串，不执行网页脚本。

支持的根结构为 `queries.GetModelPrefetch.data.model` 或 `data.model`。关键字段：

- `model.id` 与请求页面的 `m` 一致；`assets.meshes` 含 `resolution/status/url/filename`。
- `locations[]` 含 ID、index、`position`（地面）、`pano.position`（相机）、四元数 `pano.rotation`、neighbors。
- `pano.skyboxes` 含 `resolution/status/urlTemplate`，实际 `<face>` / `%3Cface%3E` 模板替换为 0–5。
- `assets.textures` 的 `<texture>` 模板编号来自已解析网格的贴图文件名，不猜贴图数量。
- `validUntil` 和签名链接只是当前下载凭据；不复制到公开索引、网页或 Git。

## 可运行的流程

```sh
node "$SKILL_DIR/scripts/matterport.mjs" plan \
  --prefetch "$JOB_DIR/prefetch.json" --source 'https://my.matterport.com/show/?m=MODEL_ID' \
  --author '页面核实的作者' --out "$JOB_DIR"

# 先取几何，才能从 DAM 确定全部贴图文件名。
node "$SKILL_DIR/scripts/assets.mjs" download --out "$JOB_DIR" --kind mesh --jobs 2

node "$SKILL_DIR/scripts/matterport.mjs" prepare \
  --prefetch "$JOB_DIR/prefetch.json" --out "$JOB_DIR"

node "$SKILL_DIR/scripts/assets.mjs" download --out "$JOB_DIR" --jobs 4
node "$SKILL_DIR/scripts/assets.mjs" verify --out "$JOB_DIR"
```

若 50K 成功而 500K 返回 403，第一步下载会返回码 2。核实报告后仍可继续 `prepare`，它只需要校验成功的 50K。缺失的 500K 始终保留在报告里；最终不是“所有源站资源均已导出”。低精几何可用于验证交互，不能将它标成高精模型。

默认选择 `2k,high,low`。必要时用 `--resolutions high,low` 限定范围。典型旧场景中它们对应 2048/1024/256px，但应读实际图像验证，不把这些尺寸套到所有场景。`stations.json` 的 `primaryResolution` 说明主全景来源；若消费者写死“高清 2K”，需要同步修正显示。

输出布局与神庙 demo 的相对引用兼容：

```text
JOB_DIR/
  manifest.json                 当前下载地址，仅本地
  prefetch.json                 另行保存的原始响应，仅本地
  download-report.json          下载进度与哈希
  asset-index.json              可公开的校验索引
  files/
    model-50k.dam               原始几何
    model-500k.dam              仅请求实际成功时存在
    stations.json               全景位姿、连接和相对路径
    mesh.json                   验证后的几何数组，Z-up
    panos/<index>/face-<n>.jpg
    panos-medium/<index>/face-<n>.jpg
    panos-low/<index>/face-<n>.jpg
    textures/<source-filename>.jpg
    textures-low/<source-filename>.jpg
```

图像原格式为 PNG/WebP 时保留其扩展名。`prepare` 将贴图加入清单，并登记衍生几何的依赖；贴图未下载或损坏时，衍生网格不会被校验器判为完整可发布。机位 JSON 也依赖所选全景面图。

## 刷新链接与恢复

签名失效时重新正常打开同一页面、保存新响应。对于同一几何与机位集合：

```sh
node "$SKILL_DIR/scripts/matterport.mjs" plan \
  --prefetch "$JOB_DIR/prefetch-fresh.json" --out "$JOB_DIR" \
  --author '页面核实的作者' --refresh
node "$SKILL_DIR/scripts/matterport.mjs" prepare \
  --prefetch "$JOB_DIR/prefetch-fresh.json" --out "$JOB_DIR"
node "$SKILL_DIR/scripts/assets.mjs" download --out "$JOB_DIR"
```

机位/几何指纹变化时拒绝刷新，另建任务，避免把新版位姿和旧版几何混起来。新签名与旧 UUID 路径相同时，已下载文件按已有 SHA256 复用。原机位顺序、素材内容或来源可能发生变化，真正改变内容的资源身份不能强行复用。

## DAM 和相机坐标

`decodeDam` 只支持本次确认过的长度分隔几何格式：每块包含 float32 顶点、UV、varint 索引、名称和贴图文件名。它验证缓冲区边界、有限数值、顶点/UV 数量和三角形索引范围；格式不匹配就失败，不输出看似成功的空模型。

本次确认的阿布辛贝 DAM 有 21 块、62,202 顶点、55,123 三角面，文件 1,571,280 字节。这些是案例基准，不是其他场景的正确答案。

- 原数据 Z-up；Three.js 中可将 `(x,y,z)` 变为 `(x,z,-y)`。
- 相机位置与地面位置不同，不能拿全景相机高度当地面高度。
- 本案例六面到 WebGL cubemap 顺序为 `[2,4,0,5,1,3]`，全景四元数转换后额外有 90° yaw 与水平采样翻转。先在一个辨识度高的位置对齐，再复用；不要在其他版本盲套。
- 原 neighbors 常表示可见机位，可能跨越整座大厅，不直接等于可步行边。独立/高空全景要从步行图隔离。
- 全景清晰度与几何面数是不同指标。允许相机停在任意可行走位置时，需持续将图像投到网格并处理遮挡；仅在机位之间换背景仍是定点全景。

2026-12-07 的原站 Network 检查中，漫游及 Dollhouse 请求的是 `_50k.dam`，与已下载文件相同；500K 虽列为 available，当时直接请求返回 403，未观察到播放器成功加载。这个观察不能替代另一场景、另一时间的实际网络检查。
