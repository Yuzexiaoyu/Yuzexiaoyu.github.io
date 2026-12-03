import { loadWorkshopFrames } from './home-workshop-frames';

const link = document.currentScript?.closest<HTMLElement>('.home-workshop-link');
if (link) void loadWorkshopFrames(link);
