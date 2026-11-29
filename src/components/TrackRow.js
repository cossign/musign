import React from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

function TrackRow({
  item,
  isCurrent,
  isPlaying,
  isSaved,
  playlistContextId,
  onPress,
  onLongPress,
  onActionPress,
  onSavePress,
}) {
  return (
    <TouchableOpacity
      style={[styles.row, isCurrent && styles.rowActive]}
      activeOpacity={0.75}
      onPress={() => onPress(item)}
      onLongPress={() => onLongPress(item)}
    >
      <View style={styles.thumbFrame}>
        <Image source={{ uri: item.thumbnailURL }} style={styles.thumbImage} />
        {isCurrent && (
          <View style={styles.playingOverlay}>
            <Ionicons
              name={isPlaying ? 'musical-notes' : 'pause'}
              size={18}
              color="#FF2D55"
            />
          </View>
        )}
      </View>

      <View style={styles.info}>
        <Text
          style={[styles.title, isCurrent && styles.titleActive]}
          numberOfLines={1}
        >
          {item.title}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {item.artist} · {item.durationText}
        </Text>
      </View>

      <TouchableOpacity
        style={styles.iconBtn}
        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        onPress={() => onActionPress(item, playlistContextId)}
      >
        <Ionicons
          name={playlistContextId ? 'trash-outline' : 'add'}
          size={22}
          color="#8E8E93"
        />
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.iconBtn}
        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        onPress={() => onSavePress(item)}
      >
        <Ionicons
          name={isSaved ? 'heart' : 'heart-outline'}
          size={20}
          color={isSaved ? '#FF2D55' : '#8E8E93'}
        />
      </TouchableOpacity>
    </TouchableOpacity>
  );
}

export default React.memo(TrackRow);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  rowActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  thumbFrame: {
    width: 52,
    height: 52,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#1C1C1E',
    position: 'relative',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    transform: [{ scale: 1.36 }],
  },
  playingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    flex: 1,
    marginLeft: 12,
    marginRight: 4,
  },
  title: {
    color: '#F5F5F7',
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  titleActive: {
    color: '#FF2D55',
  },
  meta: {
    color: '#8E8E93',
    fontSize: 13,
    marginTop: 3,
  },
  iconBtn: {
    padding: 7,
  },
});