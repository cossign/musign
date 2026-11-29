import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  FlatList,
  TextInput,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const IS_WEB = Platform.OS === 'web';

export default function PlaylistPickerModal({
  visible,
  track,
  playlists,
  onClose,
  onToggleTrackInPlaylist,
  onCreatePlaylist,
}) {
  const [newName, setNewName] = useState('');

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await onCreatePlaylist(trimmed);
    setNewName('');
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity style={styles.sheet} activeOpacity={1} onPress={() => {}}>
          <View style={styles.header}>
            <Text style={styles.title}>플레이리스트에 담기</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color="#8E8E93" />
            </TouchableOpacity>
          </View>

          {track && (
            <Text style={styles.trackSubtitle} numberOfLines={1}>
              {track.title}
            </Text>
          )}

          <View style={styles.createRow}>
            <TextInput
              style={styles.input}
              placeholder="새 플레이리스트 이름"
              placeholderTextColor="#8E8E93"
              value={newName}
              onChangeText={setNewName}
              onSubmitEditing={handleCreate}
            />
            <TouchableOpacity style={styles.createBtn} onPress={handleCreate}>
              <Text style={styles.createBtnText}>생성</Text>
            </TouchableOpacity>
          </View>

          {playlists.length === 0 ? (
            <Text style={styles.empty}>생성된 플레이리스트가 없습니다.</Text>
          ) : (
            <FlatList
              data={playlists}
              keyExtractor={(item) => item.id}
              style={{ maxHeight: 280 }}
              renderItem={({ item }) => {
                const included = Boolean(
                  track && item.tracks?.some((t) => t.videoID === track.videoID)
                );
                return (
                  <TouchableOpacity
                    style={styles.row}
                    onPress={() => onToggleTrackInPlaylist(item.id, track)}
                  >
                    <Ionicons
                      name={included ? 'checkmark-circle' : 'ellipse-outline'}
                      size={22}
                      color={included ? '#FF2D55' : '#8E8E93'}
                    />
                    <View style={styles.rowInfo}>
                      <Text style={styles.rowName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.rowCount}>{item.tracks?.length || 0}곡</Text>
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: IS_WEB ? 'center' : 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: IS_WEB ? 400 : undefined,
    backgroundColor: '#1C1C1E',
    borderRadius: IS_WEB ? 20 : 0,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { color: '#FFF', fontSize: 17, fontWeight: '700' },
  closeBtn: { padding: 4 },
  trackSubtitle: { color: '#8E8E93', fontSize: 13, marginTop: 4, marginBottom: 14 },
  createRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  input: {
    flex: 1,
    backgroundColor: '#2C2C2E',
    color: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 14,
  },
  createBtn: {
    backgroundColor: '#FF2D55',
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  createBtnText: { color: '#FFF', fontWeight: '700', fontSize: 14 },
  empty: { color: '#8E8E93', textAlign: 'center', paddingVertical: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  rowInfo: { marginLeft: 12, flex: 1 },
  rowName: { color: '#FFF', fontSize: 15, fontWeight: '600' },
  rowCount: { color: '#8E8E93', fontSize: 12, marginTop: 2 },
});