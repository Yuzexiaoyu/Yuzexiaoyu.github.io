**当前预加载顺序**

[已核实] 网站主页封面 → 工坊脚本、目录、主页 HTML 和两张封面并行加载 → 补齐工坊主页图片 → 启动《Lumière》音频流 → 专题商品封面 → 共享详情页及其余工坊资源 → 网站其他内容。[E1、E2] 33 和小圆共用同一队列。工坊目录在关键封面就绪后预热两套加载动画。进入专题时开始下载对应的动态背景，两个专题均由加载动画绘制第一帧，无需额外请求首帧图。[E2、E6、E7]

```mermaid
sequenceDiagram
    actor U as 用户
    participant H as 主页
    participant W as 工坊预热队列
    participant C as 共享缓存
    participant N as 网络
    participant O as 其他站点内容
    H->>H: 等当前分组封面完成或失败，工坊入口只加载一张固定鱼图
    H->>W: 启动工坊优先阶段
    par 公开站首页首批 5 个请求
        W->>N: 工坊脚本和目录 JSON
        W->>C: 缓存全部已发布物品数据
    and 工坊主页
        W->>N: 请求工坊主页 HTML
        N-->>C: 写入 Swup 缓存
    and 工坊主页两张封面
        W->>N: 并行请求物品卡片图和专题入口图
        N-->>C: 保存共享图片
    end
    opt 目录中还有其他卡片图
        W->>N: 补齐其余卡片图
    end
    Note over W,N: 全部图片完成或重试失败后，才继续
    W->>N: 读取专题 HTML 中的媒体地址
    N-->>C: 写入 Swup 缓存
    W->>N: 浏览器发起原生音频流请求
    W->>C: 保留音频元素及缓冲数据
    Note over W,N: 配乐请求发出后即可加载专题商品封面
    W->>N: 加载专题商品封面并等待完成或重试失败
    W->>N: 请求一份详情 HTML
    N-->>C: 所有物品共用 Swup 缓存，导航保留各自参数
    loop 页面可见且在线时，最多并发 6 个任务
        W->>N: 加载其余资源，启动物品视频流
        N-->>C: 缓存图片和模型，保留视频元素和缓冲数据
    end
    opt 用户在预热途中或完成后点击
        U->>C: 打开专题链接
        C->>N: 首次进入时请求带指纹的动态背景包
        C-->>U: 在沙箱 iframe 中播放并复用音频元素
    end
    W-->>H: 工坊预热结束，配乐和物品视频可继续缓冲
    H->>O: 文章、菜单和书封入队，只有桌面端预热书架动画和博客音频
```

[已核实] 小圆加载页和主背景内嵌二进制纹理。Hugo 通过[小圆资源模板](../layouts/partials/workshop/madoka-pack.html)将两个文件原样发布为带指纹的 `.bin`，避免 HTML 处理环节按 UTF-8 转码。工坊目录和专题页使用同一个加载包地址。浏览器收到完整字节后创建 `text/html;charset=windows-1252` 的 Blob，在沙箱中播放。[E6]

[已核实] 工坊目录可以在小圆封面缩放时下载加载页。支持原子移动的浏览器会等缩放结束，再在隐藏的沙箱中绘制第一帧并暂停。按下鼠标、触摸或聚焦卡片时可以直接准备首帧。进入专题时，已画好首帧的沙箱直接显示。冷启动时先显示专题底色，等动画画好第一帧再显示。动态背景同时开始下载和初始化。背景画好第一帧并接通指针后，加载动画可以撕开。等待期间不加载备用静帧，只有加载失败或超时退出且背景尚未就绪时才显示静帧。[E6]

[已核实] 小圆和 33 每次进入都先显示 0% 约 100 毫秒，再用 1.8 秒匀速走到 100%，满格 140 毫秒后开始转场。预热和命中缓存都保留这段动画。画面与进度条共用可见时间，切到后台暂停，单帧最多推进 65 毫秒，避免卡顿后跳过一段动画。[E6、E7]

[已核实] 浏览器按收到的解压后字节数和 Hugo 提供的原文件大小计算动态背景的下载进度，作为进度条上限。慢网时进度条等到后续数据到达，再按原速继续，重试时不回退。背景首帧就绪前最多显示 99%。背景加载失败时使用静帧，跳过 100%。[E6、E7]

[已核实] 小圆的《Sis puella magica!》在点击专题卡片或直接进入专题时开始缓冲。撕开动画开始时，专题主页开始循环播放配乐。浏览器拦截自动播放时，返回工坊链接旁会出现“播放配乐”按钮。离开专题会暂停配乐，在加载期间离开也不会触发后续播放。[E6]

[已核实] 小圆加载页和主背景都保留 3840 像素长边。加载时，浏览器分别合成纸面和暗角，透明画布逐帧绘制木马、丝线和进度条。纸背纹理分段生成。主背景在支持并行编译的设备上异步等待着色器就绪，画好首帧并接通指针后暂停连续绘制。此时若窗口尺寸发生变化，只有画布像素尺寸改变才重绘背景。撕开前约 140 毫秒恢复连续绘制。加载页异常退出也会解除暂停。[E6]

[已核实] 加载页用透明的备用画布试绘裂边，纸面位置稳定后再合并图层。撕开时，浏览器移动两张纸面，加载页只重画裂边和巡游区域。主背景按可见时间推进，提前画好裂口将露出的区域，纸面完全移开前就恢复全幅绘制。WebGL 渲染器每帧一次上传五层飘带和粒子的顶点，再按原顺序绘制。水面倒影只需要地平线上方的场景和下方一小段供模糊和辉光采样的区域。昼夜切换和长按特效始终绘制全幅。支持 Worker 的浏览器会把鼠标和触摸事件直接送到渲染线程。[E6]

[已核实] 所有浏览器都沿纸褶的轮廓点分段绘制两侧金边，相邻的短矩形在接头处略微重叠。这能避开 Firefox 在两张 4K 纸面上给整条锯齿路径描边时出现的掉帧。检查流畅度时，应在 Firefox 和 Chrome 实际窗口中快速移动鼠标，对照撕开和完全展开时的画面。单看背景渲染线程的回调频率会漏掉这类问题。[E6]

[已核实] 纸幕撕开期间和完全展开后，主背景都在每帧开始时取最新的鼠标位置。支持 `pointerrawupdate` 的浏览器会立即转发鼠标采样，其他浏览器使用 `pointermove`。拖动、按下和抬起按原顺序处理。WebGL 渲染线程先提交当前视角，再计算下一帧的涟漪。[E6]

[已核实] 33 的《花葬》内嵌海岸油画和透明旅人两张 AVIF。海岸按屏幕比例裁切，保留落日和海面倒影。Canvas 在油画的浪尖采样高光位置，逐帧绘制波光和花田上方的光点。围巾和衣料逐片消失，每片花瓣从被移除的像素位置飞出。首帧等待期间保留人物轮廓。转场开始时播放《Lumière》，花瓣散尽才显示商品和购物车。移动端保留低画质暮海。背景失败时使用独立的 WebP 静帧。[E7]

[已核实] 3G 允许预热；同一视频只选设备会播放的版本。后台、离线暂停新任务，导航保留共享资源。[E1、E2、E3]

专项检查覆盖配乐、商品预热顺序、专题进入时的下载，以及返回目录再进入时的缓存复用。小圆专题额外检查待机帧复用、加载期间的指针输入、撕幕透视、快速移动鼠标时的坐标转发、失败恢复与离开时清理。[E2、E4、E6]

[已核实] 部署脚本同步改写 `workshop-media-base`、公开目录和 `data-cover`。首页预加载清单、目录页头和专题卡片使用相同的带指纹 AVIF 地址，共享下载中的请求和完成后的 Blob。直接打开目录时也只下载每张专题封面一次。[E2、E3、E4、E5]

- E1：[首页调度](/D:/Yuzexiaoyu.space/assets/ts/page-preload.ts)
- E2：[首批并行请求](../assets/ts/workshop-topic.ts)、[工坊全量队列](/D:/Yuzexiaoyu.space/assets/ts/workshop-preload-all.ts)、[详情页共享](../assets/js/swup-preload-requests.js)
- E3：[共享资源缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-resources.ts)
- 流式复用：[原生媒体缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-streaming.ts)
- E4：[预加载检查](../scripts/verify-workshop-full-preload.cjs)、[移动端检查](../scripts/verify-mobile-preload.cjs)、[专题检查](../scripts/verify-workshop-topic.cjs)
- E5：[部署地址改写](/D:/Yuzexiaoyu.space/scripts/replace-media-links.py)
- E6：[小圆专题检查](../scripts/verify-workshop-madoka.cjs)、[加载页](../assets/prints/madoka/Carrousel-Compact.html)、[撕幕衔接](../assets/ts/workshop-topic-intro.ts)、[背景场景](../assets/prints/madoka/Requiem-Luna-IV-4K-Compact.html)、[配乐时机](../assets/ts/workshop-topic.ts)、[专题配乐](../assets/ts/workshop-topic-music.ts)
- E7：[花葬场景](../assets/prints/expedition-33/farewell.js)、[海岸绘制](../assets/prints/expedition-33/coast.js)、[人物消散与花瓣](../assets/prints/expedition-33/dissolve.js)、[33 专题模板](../layouts/_default/print-expedition.html)、[进度和回退检查](../scripts/verify-workshop-madoka.cjs)、[商品显示时机](../scripts/verify-workshop-topic.cjs)

[未验证] 真机 Safari 与生产端到端导航；本地 CDN 用例通过路由提供测试数据。部署后按项目约定不做人工作业核验。
