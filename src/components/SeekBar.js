import React, { useRef, useState, useEffect } from 'react';
import { View, Text, PanResponder, Platform, StyleSheet } from 'react-native';

function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const min = Math.floor(safe / 60);
  const sec = safe % 60;
  return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

export default function SeekBar({ positionSec, durationSec, onSeek }) {
  const barRef = useRef(null);
  const layoutRef = useRef({ x: 0, width: 1 });
  const durationRef = useRef(1);
  const onSeekRef = useRef(onSeek);
  const dragSecRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [dragSec, setDragSec] = useState(0);

  useEffect(() => {
    durationRef.current = Math.max(durationSec || 1, 1);
  }, [durationSec]);

  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  const measureBar = () => {
    if (Platform.OS === 'web' && barRef.current?.getBoundingClientRect) {
      const rect = barRef.current.getBoundingClientRect();
      layoutRef.current = { x: rect.left, width: Math.max(rect.width, 1) };
      return layoutRef.current;
    }
    if (barRef.current?.measureInWindow) {
      barRef.current.measureInWindow((x, _y, width) => {
        if (width > 0) {
          layoutRef.current = { x, width };
        }
      });
    }
    return layoutRef.current;
  };

  const calcSecondsFromEvent = (evt, gestureState) => {
    const dur = durationRef.current;
    let ratio = 0;

    if (Platform.OS === 'web' && barRef.current?.getBoundingClientRect) {
      const rect = barRef.current.getBoundingClientRect();
      const width = Math.max(rect.width, 1);
      const ne = evt?.nativeEvent || {};
      const touch = ne.touches?.[0] || ne.changedTouches?.[0];
      const clientX = touch?.clientX ?? ne.clientX;
      const pageX = touch?.pageX ?? ne.pageX ?? gestureState?.moveX ?? gestureState?.x0;

      const relX =
        typeof clientX === 'number'
          ? clientX - rect.left
          : typeof pageX === 'number'
          ? pageX - (rect.left + (window.scrollX || 0))
          : 0;
      ratio = relX / width;
    } else {
      const { x, width } = layoutRef.current;
      const ne = evt?.nativeEvent || {};
      const pageX = ne.pageX ?? gestureState?.moveX ?? gestureState?.x0;
      if (typeof pageX === 'number' && width > 1) {
        ratio = (pageX - x) / width;
      } else if (typeof ne.locationX === 'number' && width > 1) {
        ratio = ne.locationX / width;
      }
    }

    const clamped = Math.min(Math.max(ratio, 0), 1);
    return clamped * dur;
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt, gestureState) => {
        measureBar();
        const sec = calcSecondsFromEvent(evt, gestureState);
        dragSecRef.current = sec;
        setDragSec(sec);
        setIsDragging(true);
      },
      onPanResponderMove: (evt, gestureState) => {
        const sec = calcSecondsFromEvent(evt, gestureState);
        dragSecRef.current = sec;
        setDragSec(sec);
      },
      onPanResponderRelease: (evt, gestureState) => {
        const sec = calcSecondsFromEvent(evt, gestureState);
        dragSecRef.current = sec;
        setIsDragging(false);
        onSeekRef.current?.(sec);
      },
      onPanResponderTerminate: () => {
        setIsDragging(false);
      },
    })
  ).current;

  const displaySec = isDragging ? dragSec : positionSec;
  const safeDur = Math.max(durationSec || 1, 1);
  const ratio = Math.min(Math.max(displaySec / safeDur, 0), 1);

  return (
    <View style={styles.wrapper}>
      <View
        ref={barRef}
        onLayout={measureBar}
        style={[styles.hitArea, Platform.OS === 'web' && styles.webCursor]}
        {...panResponder.panHandlers}
      >
        <View style={[styles.trackBg, isDragging && styles.trackBgActive]}>
          <View style={[styles.trackFill, { width: `${ratio * 100}%` }]} />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            isDragging && styles.thumbActive,
            { left: `${ratio * 100}%` },
          ]}
        />
      </View>

      <View style={styles.timeRow}>
        <Text style={[styles.timeText, isDragging && styles.timeTextActive]}>
          {formatTime(displaySec)}
        </Text>
        <Text style={styles.timeText}>{formatTime(durationSec)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { width: '100%' },
  hitArea: {
    height: 30,
    justifyContent: 'center',
    position: 'relative',
  },
  webCursor: {
    cursor: 'pointer',
    userSelect: 'none',
  },
  trackBg: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    overflow: 'hidden',
  },
  trackBgActive: {
    height: 6,
    borderRadius: 3,
  },
  trackFill: {
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 3,
  },
  thumb: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    marginLeft: -6,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  thumbActive: {
    width: 16,
    height: 16,
    borderRadius: 8,
    marginLeft: -8,
    backgroundColor: '#FF2D55',
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  timeText: {
    color: 'rgba(255, 255, 255, 0.55)',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  timeTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});