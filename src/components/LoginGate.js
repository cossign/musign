import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  checkSession,
  loginWithInvite,
  setUnauthorizedHandler,
} from '../services/authService';

export default function AuthGate({ children }) {
  const isWeb = Platform.OS === 'web';
  const [status, setStatus] = useState(isWeb ? 'checking' : 'authenticated');
  const [uid, setUid] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isWeb) return;

    setUnauthorizedHandler(() => {
      setStatus('unauthenticated');
      setPassword('');
      setErrorMsg('세션이 만료되었습니다. 다시 로그인해 주세요.');
    });

    let alive = true;
    (async () => {
      const result = await checkSession();
      if (!alive) return;
      if (result.authenticated) {
        setStatus('authenticated');
      } else {
        setStatus('unauthenticated');
        if (result.blocked && result.error) {
          setErrorMsg(result.error);
        }
      }
    })();

    return () => {
      alive = false;
      setUnauthorizedHandler(null);
    };
  }, [isWeb]);

  const handleSubmit = async () => {
    if (submitting) return;
    const cleanUid = uid.trim();
    const cleanPw = password.trim();

    if (!cleanUid || !cleanPw) {
      setErrorMsg('초대장 아이디와 비밀번호를 모두 입력해 주세요.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');

    const res = await loginWithInvite(cleanUid, cleanPw);
    setSubmitting(false);

    if (res.ok) {
      setPassword('');
      setStatus('authenticated');
      return;
    }

    setErrorMsg(res.error || '로그인에 실패했습니다.');
  };

  if (status === 'authenticated') {
    return children;
  }

  if (status === 'checking') {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color="#A78BFA" />
        <Text style={styles.checkingText}>접속 보안 확인 중...</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.card}>
        <Text style={styles.brand}>MUSIGN</Text>
        <Text style={styles.subtitle}>초대받은 사용자만 이용할 수 있습니다</Text>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>초대 아이디</Text>
          <TextInput
            style={styles.input}
            value={uid}
            onChangeText={setUid}
            placeholder="ms_xxxxxx"
            placeholderTextColor="#6B7280"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!submitting}
            returnKeyType="next"
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>비밀번호</Text>
          <View style={styles.pwRow}>
            <TextInput
              style={[styles.input, styles.pwInput]}
              value={password}
              onChangeText={setPassword}
              placeholder="초대장 비밀번호 붙여넣기"
              placeholderTextColor="#6B7280"
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!submitting}
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
            />
            <TouchableOpacity
              style={styles.toggleBtn}
              onPress={() => setShowPassword((prev) => !prev)}
              disabled={submitting}
            >
              <Text style={styles.toggleText}>{showPassword ? '숨김' : '보기'}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
          onPress={handleSubmit}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.submitText}>입장하기</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.notice}>
          보안을 위해 한국 IP에서만 접속 가능하며, 5회 연속 실패 시 해당 아이디가 잠깁니다.
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0F',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    minHeight: '100%',
  },
  checkingText: {
    marginTop: 14,
    color: '#9CA3AF',
    fontSize: 14,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#14141D',
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: '#262636',
  },
  brand: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: 3,
    textAlign: 'center',
  },
  subtitle: {
    color: '#9CA3AF',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 24,
  },
  fieldGroup: {
    marginBottom: 16,
  },
  label: {
    color: '#D1D5DB',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#0E0E15',
    borderWidth: 1,
    borderColor: '#2D2D3F',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#FFFFFF',
    fontSize: 15,
  },
  pwRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pwInput: {
    flex: 1,
  },
  toggleBtn: {
    marginLeft: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: '#1F1F2E',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2D2D3F',
  },
  toggleText: {
    color: '#C4B5FD',
    fontSize: 13,
    fontWeight: '600',
  },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    borderRadius: 10,
    padding: 10,
    marginBottom: 14,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    lineHeight: 18,
  },
  submitBtn: {
    backgroundColor: '#7C3AED',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  notice: {
    color: '#6B7280',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 18,
  },
});