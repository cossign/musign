import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Switch,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const IS_WEB = Platform.OS === 'web';

const SORT_OPTIONS = [
  { key: 'newest', label: '최신 생성순' },
  { key: 'name', label: '이름순 (가나다)' },
  { key: 'count', label: '곡 많은 순' },
];

export default function PlaylistSettingsModal({
  visible,
  activePlaylist,
  sortMode,
  autoLyricsSearch,
  onToggleAutoLyricsSearch,
  engineMode = 'webview',
  onChangeEngineMode,
  onChangeSortMode,
  onRenamePlaylist,
  onShuffleSavePlaylist,
  onDeletePlaylist,
  onClearRecentSearches,
  onClearRecentlyPlayed,
  onClose,
}) {
  const [editName, setEditName] = useState('');

  useEffect(() => {
    if (visible && activePlaylist) {
      setEditName(activePlaylist.name || '');
    }
  }, [visible, activePlaylist]);

  const handleRenameSubmit = () => {
    const trimmed = editName.trim();
    if (!trimmed || !activePlaylist) return;
    onRenamePlaylist(activePlaylist.id, trimmed);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity style={styles.sheet} activeOpacity={1} onPress={() => {}}>
          <View style={styles.header}>
            <Text style={styles.title}>
              {activePlaylist ? '플레이리스트 설정' : '목록 및 앱 설정'}
            </Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color="#8E8E93" />
            </TouchableOpacity>
          </View>

          {activePlaylist ? (
            <View>
              <Text style={styles.sectionLabel}>플레이리스트 이름 변경</Text>
              <View style={styles.renameRow}>
                <TextInput
                  style={styles.input}
                  value={editName}
                  onChangeText={setEditName}
                  placeholder="새 이름 입력"
                  placeholderTextColor="#6E6E73"
                  onSubmitEditing={handleRenameSubmit}
                />
                <TouchableOpacity style={styles.saveBtn} onPress={handleRenameSubmit}>
                  <Text style={styles.saveBtnText}>저장</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.actionRow}
                onPress={() => {
                  onShuffleSavePlaylist(activePlaylist);
                  onClose();
                }}
              >
                <Ionicons name="shuffle" size={20} color="#E4E4E7" />
                <Text style={styles.actionText}>곡 순서 랜덤 섞기 후 저장</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.actionRow, styles.dangerRow]}
                onPress={() => {
                  onClose();
                  onDeletePlaylist(activePlaylist);
                }}
              >
                <Ionicons name="trash-outline" size={20} color="#FF453A" />
                <Text style={styles.dangerText}>이 플레이리스트 삭제</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              {/* 재생 엔진 선택 (웹 전용, 상호 배타 토글) */}
              {IS_WEB && onChangeEngineMode && (
                <View style={{ marginBottom: 18 }}>
                  <Text style={styles.sectionLabel}>재생 엔진 (하나만 활성화)</Text>
                  <TouchableOpacity
                    style={[
                      styles.toggleCard,
                      engineMode === 'webview' && styles.engineCardActive,
                    ]}
                    activeOpacity={0.8}
                    onPress={() => onChangeEngineMode('webview')}
                  >
                    <View style={{ flex: 1, marginRight: 12 }}>
                      <Text style={styles.toggleTitle}>Web View</Text>
                      <Text style={styles.toggleDesc}>
                        기존 숨김 플레이어 (가사 싱크 · 미니 플레이어 · 시크바)
                      </Text>
                    </View>
                    <View
                      pointerEvents="none"
                      style={[
                        styles.switchTrack,
                        engineMode === 'webview' && styles.switchTrackOn,
                      ]}
                    >
                      <View
                        style={[
                          styles.switchThumb,
                          engineMode === 'webview' && styles.switchThumbOn,
                        ]}
                      />
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.toggleCard,
                      { marginTop: 8 },
                      engineMode === 'background' && styles.engineCardActive,
                    ]}
                    activeOpacity={0.8}
                    onPress={() => onChangeEngineMode('background')}
                  >
                    <View style={{ flex: 1, marginRight: 12 }}>
                      <Text style={styles.toggleTitle}>For background</Text>
                      <Text style={styles.toggleDesc}>
                        유튜브 embed + 내부 큐 직접 송출 (전체화면 → 홈 → PiP 닫기)
                      </Text>
                    </View>
                    <View
                      pointerEvents="none"
                      style={[
                        styles.switchTrack,
                        engineMode === 'background' && styles.switchTrackOn,
                      ]}
                    >
                      <View
                        style={[
                          styles.switchThumb,
                          engineMode === 'background' && styles.switchThumbOn,
                        ]}
                      />
                    </View>
                  </TouchableOpacity>
                </View>
              )}

              {/* 검색 편의 설정 */}
              <Text style={styles.sectionLabel}>검색 설정</Text>
              <TouchableOpacity
                style={styles.toggleCard}
                activeOpacity={0.8}
                onPress={onToggleAutoLyricsSearch}
              >
                <View style={{ flex: 1, marginRight: 12 }}>
                  <Text style={styles.toggleTitle}>lyrics 자동완성</Text>
                  <Text style={styles.toggleDesc}>
                    검색어 뒤에 자동으로 &apos; lyrics&apos;를 붙여 가사 영상 우선 검색
                  </Text>
                </View>
                <View
                  pointerEvents="none"
                  style={[styles.switchTrack, autoLyricsSearch && styles.switchTrackOn]}
                >
                  <View
                    style={[styles.switchThumb, autoLyricsSearch && styles.switchThumbOn]}
                  />
                </View>
              </TouchableOpacity>

              <Text style={[styles.sectionLabel, { marginTop: 18 }]}>플레이리스트 정렬</Text>
              <View style={styles.sortGroup}>
                {SORT_OPTIONS.map((opt) => {
                  const selected = sortMode === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      style={[styles.sortOption, selected && styles.sortOptionActive]}
                      onPress={() => onChangeSortMode(opt.key)}
                    >
                      <Text style={[styles.sortText, selected && styles.sortTextActive]}>
                        {opt.label}
                      </Text>
                      {selected && <Ionicons name="checkmark" size={18} color="#FF2D55" />}
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={[styles.sectionLabel, { marginTop: 18 }]}>기록 관리</Text>
              <TouchableOpacity
                style={styles.actionRow}
                onPress={() => {
                  onClearRecentSearches();
                  onClose();
                }}
              >
                <Ionicons name="search-outline" size={19} color="#E4E4E7" />
                <Text style={styles.actionText}>최근 검색어 모두 비우기</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.actionRow}
                onPress={() => {
                  onClearRecentlyPlayed();
                  onClose();
                }}
              >
                <Ionicons name="time-outline" size={19} color="#E4E4E7" />
                <Text style={styles.actionText}>다시 듣기 기록 모두 비우기</Text>
              </TouchableOpacity>
            </View>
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
    paddingBottom: 30,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  title: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  closeBtn: { padding: 4 },
  sectionLabel: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
  },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#262629',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  engineCardActive: {
    borderWidth: 1,
    borderColor: 'rgba(255, 45, 85, 0.55)',
    backgroundColor: 'rgba(255, 45, 85, 0.08)',
  },
  toggleTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  toggleDesc: {
    color: '#8E8E93',
    fontSize: 12,
    marginTop: 3,
    lineHeight: 16,
  },
  switchTrack: {
    width: 46,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#3A3A3C',
    padding: 2,
    justifyContent: 'center',
  },
  switchTrackOn: {
    backgroundColor: '#FF2D55',
  },
  switchThumb: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    transform: [{ translateX: 0 }],
  },
  switchThumbOn: {
    transform: [{ translateX: 20 }],
  },
  renameRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  input: {
    flex: 1,
    backgroundColor: '#2C2C2E',
    color: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    fontSize: 14,
    ...(IS_WEB ? { outlineStyle: 'none' } : {}),
  },
  saveBtn: {
    backgroundColor: '#FF2D55',
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  saveBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  sortGroup: {
    backgroundColor: '#262629',
    borderRadius: 12,
    overflow: 'hidden',
  },
  sortOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#36363A',
  },
  sortOptionActive: {
    backgroundColor: 'rgba(255, 45, 85, 0.1)',
  },
  sortText: { color: '#E4E4E7', fontSize: 14, fontWeight: '500' },
  sortTextActive: { color: '#FF2D55', fontWeight: '700' },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2C2C2E',
  },
  actionText: { color: '#E4E4E7', fontSize: 15, fontWeight: '500' },
  dangerRow: { borderBottomWidth: 0, marginTop: 4 },
  dangerText: { color: '#FF453A', fontSize: 15, fontWeight: '600' },
});