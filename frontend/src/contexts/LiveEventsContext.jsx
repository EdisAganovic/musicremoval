import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { BACKEND_URL } from '../config';

const LiveEventsContext = createContext({
  connected: false,
  notifications: [],
  unreadCount: 0,
  consoleLogs: [],
  tasks: {},
  queue: [],
  queueProcessing: false,
});

// eslint-disable-next-line react-refresh/only-export-components -- context + hook co-location is intentional
export const useLiveEvents = () => useContext(LiveEventsContext);

const buildWebSocketUrl = () => {
  const base = BACKEND_URL.replace(/\/+$/, '');
  const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsBase}/api/ws/events`;
};

export const LiveEventsProvider = ({ children }) => {
  const [connected, setConnected] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [consoleLogs, setConsoleLogs] = useState([]);
  const [tasks, setTasks] = useState({});
  const [queue, setQueue] = useState([]);
  const [queueProcessing, setQueueProcessing] = useState(false);

  const wsRef = useRef(null);
  const retryDelayRef = useRef(1000);
  const reconnectTimerRef = useRef(null);

  useEffect(() => {
    let unmounted = false;

    const applyPayload = (data) => {
      if (!data || typeof data !== 'object') return;
      if (data.notifications) {
        setNotifications(data.notifications.notifications || []);
        setUnreadCount(data.notifications.unread_count || 0);
      }
      if (data.console_logs) {
        setConsoleLogs(data.console_logs);
      }
      if (data.tasks) {
        setTasks(data.tasks);
      }
      if (data.queue) {
        setQueue(data.queue.items || []);
        setQueueProcessing(Boolean(data.queue.processing));
      }
    };

    const connect = () => {
      if (unmounted) return;
      try {
        const socket = new WebSocket(buildWebSocketUrl());
        wsRef.current = socket;

        socket.onopen = () => {
          if (unmounted) return;
          setConnected(true);
          retryDelayRef.current = 1000;
        };

        socket.onmessage = (event) => {
          if (unmounted) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg?.type === 'snapshot' || msg?.type === 'update') {
              applyPayload(msg.data);
            }
          } catch {
            // Ignore malformed frames
          }
        };

        socket.onclose = () => {
          if (unmounted) return;
          setConnected(false);
          const delay = retryDelayRef.current;
          retryDelayRef.current = Math.min(delay * 2, 10000);
          reconnectTimerRef.current = setTimeout(connect, delay);
        };

        socket.onerror = () => {
          socket.close();
        };
      } catch {
        if (!unmounted) {
          const delay = retryDelayRef.current;
          retryDelayRef.current = Math.min(delay * 2, 10000);
          reconnectTimerRef.current = setTimeout(connect, delay);
        }
      }
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  return (
    <LiveEventsContext.Provider
      value={{
        connected,
        notifications,
        unreadCount,
        consoleLogs,
        tasks,
        queue,
        queueProcessing,
      }}
    >
      {children}
    </LiveEventsContext.Provider>
  );
};
