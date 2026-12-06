**当前预加载顺序｜2026-12-06**

[已核实] 主页封面完成后，集中预热整个工坊；其他站点内容随后执行。[E1、E2]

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
    W->>N: 并行加载脚本和目录 JSON
    W->>C: 缓存全部已发布物品数据
    par 工坊页面
        W->>N: 目录、全部详情、专题 HTML
        N-->>C: 写入 Swup 缓存
    and 工坊资源准备
        W->>W: 枚举图片、视频、配乐、模型及组件
    end
    loop 最多 6 个后台任务；可见且在线
        W->>N: 下载资源；失败重试或使用原文件
        N-->>C: 保存结果和共享 Promise
    end
    opt 用户在预热途中或完成后点击
        U->>C: 打开工坊链接
        C-->>U: 复用 HTML 与已下载媒体；未完成则等待同一请求
    end
    W-->>H: 本轮完成
    H->>O: 文章、菜单、书架、博客音频依次入队
```

[已核实] 3G 允许预热；同一视频只选设备会播放的版本。后台、离线暂停新任务，导航保留共享资源。[E1、E2、E3]

[已核实] 5 项本地浏览器检查通过；当前桌面和移动端均覆盖 6 个页面、26 项去重工坊媒体资源，点击未重复下载已预热的工坊内容；移动端用例还覆盖 CDN 地址改写后的缓存复用。[E4]

- E1：[首页调度](/D:/Yuzexiaoyu.space/assets/ts/page-preload.ts)
- E2：[工坊全量队列](/D:/Yuzexiaoyu.space/assets/ts/workshop-preload-all.ts)
- E3：[共享资源缓存](/D:/Yuzexiaoyu.space/assets/ts/workshop-resources.ts)
- E4：[专项检查](/D:/Yuzexiaoyu.space/scripts/verify-workshop-full-preload.cjs)、[执行日志](/D:/Yuzexiaoyu.space/.local/workshop-full-preload/results.txt)

[未验证] 真机 Safari 与生产 CDN；部署后按项目约定不做人工作业核验。
