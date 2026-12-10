/**
 * Testador local de Web Push (para desenvolvimento)
 * Simula uma notificação push localmente
 */
export async function testLocalPushNotification() {
  if ('serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.ready;

    // Simular um evento push
    registration.showNotification('🧪 Teste de Notificação', {
      body: 'Esta é uma notificação de teste enviada localmente',
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      tag: 'test-notification',
      data: {
        url: '/',
        saleId: 'test-123'
      }
    });

    console.log('✅ Notificação de teste enviada localmente');
  }
}
