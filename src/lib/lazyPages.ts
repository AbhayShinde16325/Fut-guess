export const loadRoomPage = () => import('../pages/RoomPage').then((module) => ({ default: module.RoomPage }));
export const loadPracticePage = () => import('../pages/PracticePage').then((module) => ({ default: module.PracticePage }));

export function preloadRoomPage(): void {
  void loadRoomPage().catch(() => {
    // The route loader will surface its own failure if navigation continues.
  });
}
