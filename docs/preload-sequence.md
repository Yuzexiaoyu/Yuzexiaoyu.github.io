**当前预加载顺序｜2026-12-18**

[已核实] 网站主页封面 → 工坊脚本、目录、主页 HTML 和两张封面并行加载 → 补齐工坊主页图片 → 启动《Lumière》音频流 → 专题商品封面 → 共享详情页及其余工坊资源 → 网站其他内容。[E1、E2] 全部专题入口（33 与 Madoka）共用同一队列：目录 HTML 解析出所有专题卡片并写入 Swup 缓存；Madoka 加载页在目录关键封面完成后预热，约 5.1 MB 的 背景仍只在进入专题后下载。[E2、E6]

```mermaid
sequenceDiagram
    actor U as 用户
    participant H as 主页
    participant W as 工坊预热队列
    participant C as 共享缓存
    participant N as 网络
    participant O as 其他站点内容
    H->>H: 等当前分组封面完成或失败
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
        C->>N: 首次进入时请求有指纹的背景 HTML
        C-->>U: 在沙箱 iframe 中播放并复用音频元素
    end
    W-->>H: 工坊预热结束，配乐和物品视频可继续缓冲
    H->>N: 桌面首页加载另外四张鱼动画帧
    H->>O: 文章、菜单和书封入队，只有桌面端预热书架动画和博客音频
```

[已核实] 工坊目录可以在小圆封面缩放时下载加载页。支持原子移动的浏览器会等缩放结束，再在隐藏的沙箱中绘制第一帧并暂停。按下鼠标、触摸或聚焦卡片时可以直接准备首帧。进入专题时复用这个沙箱，动态背景同时开始下载和初始化。背景画好第一帧并接通指针后，加载动画可以撕开。弱网超时或背景失败时显示静帧。[E6]

[已核实] 小圆加载页和主背景都保留 3840 像素长边。撕开时，浏览器移动两张纸面，加载页只重画裂边和巡游区域。主背景按可见时间推进，提前画好裂口将露出的区域，纸面完全移开前就恢复全幅绘制。昼夜切换和长按特效始终绘制全幅。支持 Worker 的浏览器会把鼠标和触摸事件直接送到渲染线程。[E6]

[已核实] 工坊目录使用《暮海 · 回澜》的静帧作为 33 号远征队封面。进入专题后才加载动态背景，移动端保留低画质，两套专题动画都跟随浏览器刷新。[E6]

[已核实] 3G 允许预热；同一视频只选设备会播放的版本。后台、离线暂停新任务，导航保留共享资源。[E1、E2、E3]

专项检查覆盖配乐、商品预热顺序、专题进入时的下载，以及返回目录再进入时的缓存复用。小圆专题额外检查待机帧复用、加载期间的指针输入、撕幕透视、失败恢复与离开时清理。[E2、E4、E6]

[已核实] 部署脚本同步改写 `workshop-media-base` 与公开目录；共享资源按该基址统一 CDN 请求和缓存键，本地构建仍走本地资源。[E3、E5]

- E1：[首页调度](/D:/Yuzexiaoyu.space/assets/ts/page-preload.ts)
- E2：[首批并行请求](../assets/ts/workshop-topic.ts)、[工坊全量队列](/D:/Yuzexiaoyu.space/assets/ts/workshop-preload-all.ts)、[详情页共享](../assets/js/swup-preload-requests.js)
- E3：[共享资源缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-resources.ts)
- 流式复用：[原生媒体缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-streaming.ts)
- E4：[预加载检查](../scripts/verify-workshop-full-preload.cjs)、[移动端检查](../scripts/verify-mobile-preload.cjs)、[专题检查](../scripts/verify-workshop-topic.cjs)
- E5：[部署地址改写](/D:/Yuzexiaoyu.space/scripts/replace-media-links.py)
- E6：[小圆专题检查](../scripts/verify-workshop-madoka.cjs)、[加载页](../assets/prints/madoka/Carrousel-Compact.html)、[背景场景](../assets/prints/madoka/Requiem-Luna-IV-4K-Compact.html)

[未验证] 真机 Safari 与生产端到端导航；本地 CDN 用例通过路由提供测试数据。部署后按项目约定不做人工作业核验。
