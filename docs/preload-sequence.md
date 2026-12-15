**当前预加载顺序｜2026-12-15**

[已核实] 网站主页封面 → 工坊脚本、目录、主页 HTML 和两张封面并行加载 → 补齐工坊主页图片 → 启动《暮海》背景 HTML 下载和《Lumière》音频流 → 专题商品封面 → 共享详情页及其余工坊资源 → 网站其他内容。[E1、E2]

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
    par 优先请求背景文件
        W->>N: 获取带有内容指纹的 Dusk33 HTML
        W->>C: 共享下载任务和生成的 Blob URL
    and 启动配乐
        W->>N: 浏览器发起原生音频流请求
        W->>C: 保留音频元素及缓冲数据
    end
    Note over W,N: 两个请求发出后即可加载专题商品封面
    W->>N: 加载专题商品封面并等待完成或重试失败
    W->>N: 请求一份详情 HTML
    N-->>C: 所有物品共用 Swup 缓存，导航保留各自参数
    loop 页面可见且在线时，最多并发 6 个任务
        W->>N: 加载其余资源，启动物品视频流
        N-->>C: 缓存图片和模型，保留视频元素和缓冲数据
    end
    opt 用户在预热途中或完成后点击
        U->>C: 打开工坊链接
        C-->>U: 在专题中加载缓存的背景 HTML 并复用音频元素
    end
    W-->>H: 工坊预热结束，配乐和物品视频可继续缓冲
    H->>N: 桌面首页加载另外四张鱼动画帧
    H->>O: 文章、菜单和书封入队，只有桌面端预热书架动画和博客音频
```

[已核实] 3G 允许预热；同一视频只选设备会播放的版本。后台、离线暂停新任务，导航保留共享资源。[E1、E2、E3]

专项检查覆盖背景和配乐的请求时机、在途请求复用、切换页面后复用缓存，以及延迟背景下载时商品封面和详情页的加载顺序。桌面及手机共用同一份背景 HTML。只有打开专题后才启动动画。[E2、E4]

[已核实] 部署脚本同步改写 `workshop-media-base` 与公开目录；共享资源按该基址统一 CDN 请求和缓存键，本地构建仍走本地资源。[E3、E5]

- E1：[首页调度](/D:/Yuzexiaoyu.space/assets/ts/page-preload.ts)
- E2：[首批并行请求](../assets/ts/workshop-topic.ts)、[工坊全量队列](/D:/Yuzexiaoyu.space/assets/ts/workshop-preload-all.ts)、[详情页共享](../assets/js/swup-preload-requests.js)
- E3：[共享资源缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-resources.ts)
- 流式复用：[原生媒体缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-streaming.ts)
- E4：[预加载检查](../scripts/verify-workshop-full-preload.cjs)、[移动端检查](../scripts/verify-mobile-preload.cjs)、[专题检查](../scripts/verify-workshop-topic.cjs)
- E5：[部署地址改写](/D:/Yuzexiaoyu.space/scripts/replace-media-links.py)

[未验证] 真机 Safari 与生产端到端导航；本地 CDN 用例通过路由提供测试数据。部署后按项目约定不做人工作业核验。
