const { Expo } = require('expo-server-sdk');

const expo = new Expo();

const sendPushNotification = async (pushToken, title, body, data = {}) => {
  if (!pushToken || !Expo.isExpoPushToken(pushToken)) return;

  try {
    const messages = [{ to: pushToken, sound: 'default', title, body, data }];
    const chunks = expo.chunkPushNotifications(messages);
    for (const chunk of chunks) {
      await expo.sendPushNotificationsAsync(chunk);
    }
  } catch (err) {
    console.error('Push notification error:', err.message);
  }
};

const sendMessageNotification = async (recipientToken, senderName, preview, data) => {
  await sendPushNotification(recipientToken, senderName, preview, {
    type: 'message',
    ...data,
  });
};

const sendCallNotification = async (recipientToken, callerName, callType, data) => {
  await sendPushNotification(
    recipientToken,
    `Incoming ${callType} call`,
    `${callerName} is calling you`,
    { type: 'call', callType, ...data }
  );
};

module.exports = { sendPushNotification, sendMessageNotification, sendCallNotification };
