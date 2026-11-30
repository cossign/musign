import React, { useState, useEffect, useRef } from 'react';
import { View, Text, Animated, Easing, Platform, StyleSheet } from 'react-native';

const IS_WEB = Platform.OS === 'web';
const GAP_PX = 48;

export default function MarqueeText({ text, style, speed = 34, delay = 1400 }) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const translateX = useRef(new Animated.Value(0)).current;

  const safeText = text || '';
  const shouldScroll = containerWidth > 0 && textWidth > containerWidth + 4;
  const itemWidth = textWidth + 6;
  const travelDistance = itemWidth + GAP_PX;

  useEffect(() => {
    setTextWidth(0);
    translateX.stopAnimation();
    translateX.setValue(0);
  }, [safeText, translateX]);

  useEffect(() => {
    translateX.stopAnimation();
    translateX.setValue(0);

    if (!shouldScroll) return;

    const duration = Math.max(2500, Math.round((travelDistance / speed) * 1000));

    const loopAnim = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(translateX, {
          toValue: -travelDistance,
          duration,
          easing: Easing.linear,
          useNativeDriver: !IS_WEB,
        }),
        Animated.timing(translateX, {
          toValue: 0,
          duration: 0,
          useNativeDriver: !IS_WEB,
        }),
      ])
    );

    loopAnim.start();
    return () => loopAnim.stop();
  }, [shouldScroll, travelDistance, speed, delay, translateX]);

  return (
    <View
      style={styles.container}
      onLayout={(e) => {
        const w = Math.floor(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - containerWidth) > 1) {
          setContainerWidth(w);
        }
      }}
    >
      {/* iOS/Web 공용 1줄 실제 너비 측정용 투명 텍스트 */}
      <View style={styles.measureWrap} pointerEvents="none">
        <Text
          numberOfLines={1}
          style={[style, styles.noShrink, IS_WEB && styles.webNoWrap]}
          onLayout={(e) => {
            const w = Math.ceil(e.nativeEvent.layout.width);
            if (w > 0 && Math.abs(w - textWidth) > 1) {
              setTextWidth(w);
            }
          }}
        >
          {safeText}
        </Text>
      </View>

      {shouldScroll ? (
        <Animated.View
          style={[
            styles.scrollTrack,
            {
              width: itemWidth * 2 + GAP_PX + 8,
              transform: [{ translateX }],
            },
          ]}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="clip"
            style={[style, styles.noShrink, { width: itemWidth }, IS_WEB && styles.webNoWrap]}
          >
            {safeText}
          </Text>
          <View style={{ width: GAP_PX, flexShrink: 0 }} />
          <Text
            numberOfLines={1}
            ellipsizeMode="clip"
            style={[style, styles.noShrink, { width: itemWidth }, IS_WEB && styles.webNoWrap]}
          >
            {safeText}
          </Text>
        </Animated.View>
      ) : (
        <Text numberOfLines={1} style={[style, styles.staticText]}>
          {safeText}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    width: '100%',
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  measureWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    opacity: 0,
    flexDirection: 'row',
    width: 10000,
  },
  scrollTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  noShrink: {
    flexShrink: 0,
  },
  staticText: {
    width: '100%',
  },
  webNoWrap: {
    whiteSpace: 'nowrap',
  },
});