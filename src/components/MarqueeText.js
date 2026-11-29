import React, { useState, useEffect, useRef } from 'react';
import { View, Text, Animated, Easing, Platform, StyleSheet } from 'react-native';

const IS_WEB = Platform.OS === 'web';
const GAP_PX = 48;

export default function MarqueeText({ text, style, speed = 34, delay = 1400 }) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const translateX = useRef(new Animated.Value(0)).current;

  const shouldScroll = containerWidth > 0 && textWidth > containerWidth + 4;

  useEffect(() => {
    setTextWidth(0);
    translateX.stopAnimation();
    translateX.setValue(0);
  }, [text, translateX]);

  useEffect(() => {
    translateX.stopAnimation();
    translateX.setValue(0);

    if (!shouldScroll) return;

    const distance = textWidth + GAP_PX;
    const duration = Math.max(2500, Math.round((distance / speed) * 1000));

    const loopAnim = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(translateX, {
          toValue: -distance,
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
  }, [shouldScroll, textWidth, containerWidth, speed, delay, translateX]);

  return (
    <View
      style={styles.container}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - containerWidth) > 1) {
          setContainerWidth(w);
        }
      }}
    >
      {/* 실제 한 줄 전체 너비 측정용 숨김 텍스트 */}
      <View style={styles.measureWrap} pointerEvents="none">
        <Text
          numberOfLines={1}
          style={[style, IS_WEB && styles.webNoWrap]}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - textWidth) > 1) {
              setTextWidth(w);
            }
          }}
        >
          {text}
        </Text>
      </View>

      {shouldScroll ? (
        <Animated.View
          style={[
            styles.scrollTrack,
            { transform: [{ translateX }] },
          ]}
        >
          <Text numberOfLines={1} style={[style, IS_WEB && styles.webNoWrap]}>
            {text}
          </Text>
          <View style={{ width: GAP_PX }} />
          <Text numberOfLines={1} style={[style, IS_WEB && styles.webNoWrap]}>
            {text}
          </Text>
        </Animated.View>
      ) : (
        <Text numberOfLines={1} style={style}>
          {text}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    width: '100%',
    justifyContent: 'center',
  },
  measureWrap: {
    position: 'absolute',
    opacity: 0,
    flexDirection: 'row',
    width: 6000,
  },
  scrollTrack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  webNoWrap: {
    whiteSpace: 'nowrap',
  },
});