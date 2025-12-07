import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mic, List, Loader2, Sparkles, AlertCircle, Trash2, Edit2, Folder, FolderOpen, X, Check, StopCircle, ChevronUp, Upload, FileAudio, FileText, ChevronDown } from 'lucide-react';

import Recorder from './components/Recorder';
import NoteDetail from './components/NoteDetail';
import { Recording, NoteData } from './types';
import { analyzeLectureAudio } from './services/geminiService';
import { formatTime, formatDate } from './utils/audioUtils';
import { useAudioRecorder } from './hooks/useAudioRecorder';
import { saveRecording, deleteAudio, getAllRecordings, updateRecording, importRecording, updateAnalysis } from './services/storageService';

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  // 1. 데이터 불러오기 (useQuery 사용)
  const { data: recordings = [] } = useQuery({
    queryKey: ['recordings'],
    queryFn: async () => {
      const data = await getAllRecordings();
      // 날짜 변환 및 정렬
      return data.map((item: any) => ({
        ...item,
        data: item.noteData,
        date: new Date(item.date),
        audioBlob: undefined 
      })).sort((a: any, b: any) => b.date.getTime() - a.date.getTime());
    },
    // 화면이 포커스될 때마다 데이터 갱신 (선택사항)
    refetchOnWindowFocus: true 
  });

  // 분석 중인 임시 녹음 상태 (DB 저장 전까지 화면에 표시용)
  const [processingRecording, setProcessingRecording] = useState<Recording | null>(null);

  // UI States
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  
  // Edit Modal State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSubject, setEditSubject] = useState('');
  
  // Import Modal State
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importAudioFile, setImportAudioFile] = useState<File | null>(null);
  const [importMdFile, setImportMdFile] = useState<File | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  // Expanded Folders
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['기타']));

  // Close dropdown logic
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    if (isDropdownOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isDropdownOpen]);

  // 폴더 자동 펼치기 (데이터 로드 시)
  useEffect(() => {
    if (recordings.length > 0) {
      const subjects = new Set(recordings.map((r: Recording) => r.subject));
      setExpandedFolders(prev => {
        const next = new Set(prev);
        subjects.forEach(s => next.add(s));
        return next;
      });
    }
  }, [recordings.length]);


  // --- Logic for Recording ---
  const handleRecordingCompleteCallback = async (blob: Blob, duration: number) => {
    // 녹음 완료 시 홈(목록)으로 이동
    navigate('/');

    const tempId = "temp-" + Date.now();
    const newRecording: Recording = {
      id: tempId,
      title: "새로운 강의 분석 중...",
      subject: "기타",
      date: new Date(),
      duration,
      audioBlob: blob,
      status: 'processing',
    };

    // 임시 상태에 추가 (화면 즉시 반영)
    setProcessingRecording(newRecording);
    
    // 분석 시작
    processAnalysis(tempId, blob, duration);
  };

  const processAnalysis = async (tempId: string, blob: Blob, duration: number) => {
    try {
      const result = await analyzeLectureAudio(blob);
      const isNewRecording = tempId.startsWith('temp-'); 
      
      if (isNewRecording) {
        console.log("새 녹음 저장 중...");
        const generatedTitle = extractTitle(result.summary) || `강의 녹음 ${new Date().toLocaleTimeString()}`;
        await saveRecording(generatedTitle, '기타', blob, result);
      } else {
        console.log("재분석 결과 업데이트 중...");
        await updateAnalysis(tempId, result);
      }
      
      // 저장 완료 후 임시 상태 제거 및 목록 새로고침
      setProcessingRecording(null);
      queryClient.invalidateQueries({ queryKey: ['recordings'] });
      
    } catch (error) {
      console.error("분석/저장 실패:", error);
      if (processingRecording) {
        setProcessingRecording({ ...processingRecording, status: 'error', errorMessage: '분석 실패' });
      }
    }
  };

  const { isRecording, duration, permissionError, analyser, startRecording, stopRecording } 
    = useAudioRecorder({ onRecordingComplete: handleRecordingCompleteCallback });

  const toggleRecording = () => isRecording ? stopRecording() : startRecording();


  // --- Edit & Delete Logic ---
  const deleteRecordingItem = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (window.confirm('정말 이 강의 노트를 삭제하시겠습니까? 복구할 수 없습니다.')) {
      try {
        await deleteAudio(id);
        queryClient.invalidateQueries({ queryKey: ['recordings'] }); // 목록 갱신
        
        // 현재 보고 있는 페이지 삭제 시 홈으로 이동
        if (location.pathname === `/notes/${id}`) {
            navigate('/');
        }
      } catch (error) {
        console.error("삭제 실패:", error);
        alert("삭제 중 오류가 발생했습니다.");
      }
    }
  };

  const startEditing = (e: React.MouseEvent, rec: Recording) => {
    e.stopPropagation();
    setEditingId(rec.id);
    setEditTitle(rec.title);
    setEditSubject(rec.subject);
    setIsDropdownOpen(false); 
  };

  const saveEdit = async () => {
    if (!editingId) return;
    try {
      await updateRecording(editingId, editTitle, editSubject);
      queryClient.invalidateQueries({ queryKey: ['recordings'] }); // 목록 갱신
      
      // 폴더 펼치기
      if (editSubject && !expandedFolders.has(editSubject)) {
        setExpandedFolders(prev => new Set(prev).add(editSubject));
      }
      
      setEditingId(null);
    } catch(error){
      console.error("수정 실패:", error);
      alert("강의 정보 수정에 실패했습니다.");
    }
  };


  // --- Import Logic ---
  const parseMarkdownContent = (content: string): { meta: Partial<Recording>, data: NoteData } | null => {
    try {
      const titleMatch = content.match(/^# (.*)$/m);
      const subjectMatch = content.match(/^과목: (.*)$/m);
      
      const summaryMatch = content.match(/## 📌 핵심 요약\n([\s\S]*?)(?=\n##)/);
      const termsMatch = content.match(/## 🔑 주요 용어\n([\s\S]*?)(?=\n##)/);
      const questionsMatch = content.match(/## 📝 예상 시험 문제\n([\s\S]*?)(?=\n##)/);
      const transcriptMatch = content.match(/## 💬 전체 스크립트\n([\s\S]*?)$/);

      if (!summaryMatch || !transcriptMatch) return null;

      const title = titleMatch ? titleMatch[1].trim() : '가져온 강의';
      const subject = subjectMatch ? subjectMatch[1].trim() : '기타';
      
      const summary = summaryMatch[1].trim();
      const transcript = transcriptMatch[1].trim();
      
      const keyTerms = termsMatch 
        ? termsMatch[1].split('\n').map(line => line.replace(/^-\s*/, '').trim()).filter(Boolean)
        : [];
        
      const examQuestions = questionsMatch
        ? questionsMatch[1].split('\n').map(line => line.replace(/^\d+\.\s*/, '').trim()).filter(Boolean)
        : [];

      return {
        meta: { title, subject },
        data: { summary, transcript, keyTerms, examQuestions }
      };
    } catch (e) {
      console.error("Markdown parsing error", e);
      return null;
    }
  };

  const handleImport = async () => {
    if (!importAudioFile && !importMdFile) return;
    setIsImporting(true);
    try {
      let initialTitle = "가져온 강의";
      if (importAudioFile) initialTitle = importAudioFile.name.replace(/\.[^/.]+$/, "");
      else if (importMdFile) initialTitle = importMdFile.name.replace(/\.[^/.]+$/, "");

      let parsedNoteData: NoteData | null = null;
      let subject = '기타';

      if (importMdFile) {
        const text = await importMdFile.text();
        const parsed = parseMarkdownContent(text);
        if (parsed) {
          parsedNoteData = parsed.data;
          if (parsed.meta.title) initialTitle = parsed.meta.title;
          if (parsed.meta.subject) subject = parsed.meta.subject;
        }
      }

      await importRecording(initialTitle, subject, importAudioFile, parsedNoteData);
      
      queryClient.invalidateQueries({ queryKey: ['recordings'] }); // 목록 갱신
      closeImportModal();
      alert("파일을 성공적으로 가져왔습니다!");

    } catch (error) {
      console.error("Import failed:", error);
      alert("파일 가져오기에 실패했습니다.");
    } finally {
      setIsImporting(false);
    }
  };

  const closeImportModal = () => {
    setImportAudioFile(null);
    setImportMdFile(null);
    setIsImportModalOpen(false);
  };


  // --- Helper Functions ---
  const toggleFolder = (subject: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      next.has(subject) ? next.delete(subject) : next.add(subject);
      return next;
    });
  };
  
  const extractTitle = (summary: string) => {
    const sentences = summary.split(/[.!?]/);
    return (sentences.length > 0 && sentences[0].length < 30) ? sentences[0] : null;
  };
  
  const getMonthLabel = (date: Date) => new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long' }).format(date);

  // 목록 데이터 구성 (임시 데이터 + 서버 데이터)
  const allRecordings = useMemo(() => {
    return processingRecording ? [processingRecording, ...recordings] : recordings;
  }, [processingRecording, recordings]);

  const groupedRecordings = useMemo(() => {
    const groups: Record<string, Recording[]> = {};
    allRecordings.forEach((rec: Recording) => {
      const subj = rec.subject || '기타';
      if (!groups[subj]) groups[subj] = [];
      groups[subj].push(rec);
    });
    return groups;
  }, [allRecordings]);

  const sortedSubjects = Object.keys(groupedRecordings).sort();

  // 라우팅 상태 확인 (사이드바 표시 여부 결정)
  const isDetailView = location.pathname.startsWith('/notes/');
  const isRecordingView = location.pathname === '/record';
  // 모바일에서 상세화면이나 녹음화면일 때는 사이드바 숨김
  const showSidebar = !(isDetailView || isRecordingView);

  return (
    <div className="flex h-screen bg-slate-50 relative overflow-hidden">
      {/* Sidebar */}
      <aside className={`w-full md:w-80 bg-white border-r border-slate-200 flex-col ${showSidebar ? 'flex' : 'hidden md:flex'}`}>
        <div className="p-5 border-b border-slate-100 bg-white flex justify-between items-center">
          <div className="flex items-center gap-2 cursor-pointer" onClick={() => navigate('/')}>
            <Sparkles className="text-indigo-600" size={24} />
            <h1 className="text-xl font-bold text-slate-800">ProfNote AI</h1>
          </div>
          <button onClick={() => setIsImportModalOpen(true)} className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors">
            <Upload size={20} />
          </button>
        </div>

        <div className="p-4">
          <button
            onClick={() => navigate('/record')}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-3 px-4 rounded-xl flex items-center justify-center gap-2 font-medium shadow-md transition-all active:scale-95"
          >
            <Mic size={20} />
            {isRecording ? "녹음 화면으로 이동" : "새 강의 녹음하기"}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-24 md:pb-4 space-y-4">
          {allRecordings.length === 0 && (
            <div className="text-center py-10 px-4 text-slate-400 text-sm">
              <p>아직 녹음된 강의가 없습니다.</p>
              <p className="mt-1">첫 번째 강의를 기록해보세요!</p>
            </div>
          )}

          {sortedSubjects.map(subject => {
             const subjectRecordings = groupedRecordings[subject];

             return (
                <div key={subject} className="mb-2">
                    <button 
                      onClick={() => toggleFolder(subject)} 
                      className="w-full flex items-center gap-2 px-3 py-2 text-slate-500 hover:text-indigo-600 hover:bg-slate-50 rounded-lg transition-colors text-sm font-semibold uppercase tracking-wider mb-1"
                    >
                        {expandedFolders.has(subject) ? <FolderOpen size={16}/> : <Folder size={16}/>}
                        {subject}
                        <span className="text-xs font-normal ml-auto bg-slate-100 px-2 py-0.5 rounded-full">
                           {subjectRecordings.length}
                        </span>
                    </button>

                    {expandedFolders.has(subject) && (
                        <div className="space-y-1 pl-2">
                            {subjectRecordings.map((rec: any, index, array) => {
                                const currentMonth = getMonthLabel(rec.date);
                                const prevMonth = index > 0 ? getMonthLabel(array[index - 1].date) : null;
                                const showHeader = index === 0 || currentMonth !== prevMonth;
                                const isActive = location.pathname === `/notes/${rec.id}`;

                                return (
                                  <React.Fragment key={rec.id}>
                                    {showHeader && (
                                      <div className="flex items-center gap-2 py-3 pr-2 pl-1 select-none">
                                        <div className="h-px bg-slate-200 flex-1"></div>
                                        <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap">{currentMonth}</span>
                                        <div className="h-px bg-slate-200 flex-1"></div>
                                      </div>
                                    )}
                                    <div className="relative group pr-2">
                                        <button
                                            onClick={() => navigate(`/notes/${rec.id}`)}
                                            className={`w-full text-left p-3 rounded-lg transition-colors flex items-start gap-3 border ${
                                                isActive 
                                                  ? 'bg-indigo-50 border-indigo-100 shadow-sm' 
                                                  : 'border-transparent hover:bg-slate-50'
                                            }`}
                                        >
                                            <div className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                                                rec.status === 'completed' ? 'bg-emerald-500' : 
                                                rec.status === 'processing' ? 'bg-amber-400 animate-pulse' : 
                                                rec.status === 'recorded' ? 'bg-blue-400' : 'bg-red-400'
                                            }`} />
                                            
                                            <div className="flex-1 min-w-0 pr-14">
                                                <h4 className={`font-medium text-sm truncate ${isActive ? 'text-indigo-900' : 'text-slate-700'}`}>
                                                  {rec.title}
                                                </h4>
                                                <div className="flex items-center justify-between mt-1 text-xs text-slate-500">
                                                  <span>{formatDate(rec.date)}</span>
                                                  <span>{formatTime(rec.duration)}</span>
                                                </div>
                                                {rec.status === 'processing' && (
                                                  <div className="mt-2 text-xs text-amber-600 flex items-center gap-1 bg-amber-50 px-2 py-1 rounded w-fit">
                                                    <Loader2 size={10} className="animate-spin" />
                                                    AI 분석 중...
                                                  </div>
                                                )}
                                                {rec.status === 'error' && (
                                                  <div className="mt-2 text-xs text-red-600 flex items-center gap-1">
                                                    <AlertCircle size={10} />
                                                    {rec.errorMessage || "분석 실패"}
                                                  </div>
                                                )}
                                            </div>
                                        </button>
                                        
                                        {/* Action Buttons */}
                                        <div className="absolute right-2 top-2 flex items-center gap-1 z-20">
                                          <div className="flex bg-white/90 backdrop-blur-sm rounded-lg shadow-sm border border-slate-100 p-0.5 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                                              <button onClick={(e) => startEditing(e, rec)} className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-md transition-colors"><Edit2 size={16}/></button>
                                              <div className="w-px bg-slate-200 my-1"></div>
                                              <button onClick={(e) => deleteRecordingItem(e, rec.id)} className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-md transition-colors"><Trash2 size={16}/></button>
                                          </div>
                                        </div>
                                    </div>
                                  </React.Fragment>
                                );
                            })}
                        </div>
                    )}
                </div>
             );
          })}
        </div>
      </aside>

      {/* Main Content Area: Routes */}
      <main className={`flex-1 flex flex-col h-full bg-slate-50 relative ${!isDetailView && !isRecordingView ? 'hidden md:flex' : 'flex'}`}>
        <Routes>
          <Route path="/" element={
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400 p-8">
              <div className="w-24 h-24 bg-slate-100 rounded-full flex items-center justify-center mb-6">
                <List size={40} className="text-slate-300" />
              </div>
              <p className="text-lg font-medium text-slate-500">강의를 선택하여 노트를 확인하세요</p>
              <p className="text-sm">좌측 목록에서 강의를 선택하거나 새로운 녹음을 시작하세요.</p>
            </div>
          } />

          <Route path="/record" element={
            <div className="h-full flex flex-col">
                <div className="md:hidden p-4">
                    <button onClick={() => navigate('/')} className="text-slate-500 hover:text-slate-800">뒤로가기</button>
                </div>
                <Recorder 
                    isRecording={isRecording}
                    duration={duration}
                    analyser={analyser}
                    permissionError={permissionError}
                    onToggleRecording={toggleRecording}
                />
            </div>
          } />

          <Route path="/notes/:id" element={<NoteDetail />} />
        </Routes>
      </main>

      {/* Floating Bottom Recording Bar */}
      {isRecording && !isRecordingView && (
        <div className="fixed bottom-0 left-0 right-0 z-50 p-4 animate-in slide-in-from-bottom-5 duration-300">
          <div className="max-w-3xl mx-auto bg-slate-900/95 backdrop-blur-md text-white rounded-2xl shadow-2xl p-3 flex items-center justify-between border border-white/10 ring-1 ring-black/5">
            <div className="flex items-center gap-4 flex-1 cursor-pointer group" onClick={() => navigate('/record')}>
              <div className="relative w-10 h-10 flex items-center justify-center bg-indigo-500 rounded-full shrink-0 group-hover:bg-indigo-400 transition-colors">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                <Mic size={20} className="relative z-10" />
              </div>
              <div>
                <p className="text-sm font-medium text-slate-200 group-hover:text-white">강의 녹음 중...</p>
                <p className="font-mono text-lg font-bold leading-none tracking-wide text-indigo-200">{formatTime(duration)}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => navigate('/record')} className="hidden sm:flex p-2 hover:bg-white/10 rounded-full text-slate-300 hover:text-white transition-colors"><ChevronUp size={24} /></button>
              <button onClick={stopRecording} className="p-3 bg-red-500 hover:bg-red-600 text-white rounded-full transition-colors shadow-lg flex items-center justify-center"><StopCircle size={24} fill="currentColor" /></button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingId && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-lg font-bold text-slate-900">강의 정보 수정</h3>
              <button onClick={() => setEditingId(null)} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">강의 제목</label>
                <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all" autoFocus />
              </div>
              <div className="relative">
                <label className="block text-sm font-medium text-slate-700 mb-1">과목 (폴더명)</label>
                <div className="relative" ref={dropdownRef}>
                  <input type="text" value={editSubject} onChange={(e) => setEditSubject(e.target.value)} onFocus={() => setIsDropdownOpen(true)} className="w-full pl-10 pr-10 px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all" />
                  <Folder className="absolute left-3 top-2.5 text-slate-400" size={16} />
                  <button onClick={() => setIsDropdownOpen(!isDropdownOpen)} className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 outline-none" tabIndex={-1}><ChevronDown size={16} className={`transition-transform duration-200 ${isDropdownOpen ? 'rotate-180' : ''}`} /></button>
                  {isDropdownOpen && sortedSubjects.length > 0 && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto animate-in fade-in zoom-in-95 duration-100">
                      {sortedSubjects.map(s => (
                        <div key={s} onMouseDown={(e) => { e.preventDefault(); setEditSubject(s); setIsDropdownOpen(false); }} className="px-4 py-2.5 text-sm text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer flex items-center gap-2 transition-colors border-b border-slate-50 last:border-none">
                          <Folder size={14} /> {s}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex gap-3 mt-8">
              <button onClick={() => setEditingId(null)} className="flex-1 px-4 py-2 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium transition-colors">취소</button>
              <button onClick={saveEdit} className="flex-1 px-4 py-2 text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg font-medium shadow-md transition-all active:scale-95 flex items-center justify-center gap-2"><Check size={18} />저장하기</button>
            </div>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {isImportModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-6">
              <div className="flex items-center gap-2">
                <Upload size={24} className="text-indigo-600" />
                <h3 className="text-lg font-bold text-slate-900">파일 가져오기</h3>
              </div>
              <button onClick={closeImportModal} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>
            
            <p className="text-slate-500 text-sm mb-6">녹음 파일과 기존 노트 파일을 업로드하여 목록에 추가합니다.</p>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">녹음 파일 <span className="text-slate-400 font-normal">(선택)</span></label>
                <div className={`border-2 border-dashed rounded-xl p-4 transition-colors ${importAudioFile ? 'border-indigo-300 bg-indigo-50' : 'border-slate-300 hover:border-indigo-400'}`}>
                   <input type="file" id="audio-upload" accept="audio/*" className="hidden" onChange={(e) => setImportAudioFile(e.target.files?.[0] || null)} />
                   <label htmlFor="audio-upload" className="flex flex-col items-center justify-center cursor-pointer">
                      {importAudioFile ? (
                        <div className="flex items-center gap-2 text-indigo-700"><FileAudio size={20} /><span className="truncate max-w-[200px] text-sm font-medium">{importAudioFile.name}</span></div>
                      ) : (
                        <><Upload size={24} className="text-slate-400 mb-2" /><span className="text-sm text-slate-500">오디오 파일 선택 (mp3, webm 등)</span></>
                      )}
                   </label>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">노트 파일 (.md) <span className="text-slate-400 font-normal">(선택)</span></label>
                <div className={`border-2 border-dashed rounded-xl p-4 transition-colors ${importMdFile ? 'border-emerald-300 bg-emerald-50' : 'border-slate-300 hover:border-emerald-400'}`}>
                   <input type="file" id="md-upload" accept=".md,.txt" className="hidden" onChange={(e) => setImportMdFile(e.target.files?.[0] || null)} />
                   <label htmlFor="md-upload" className="flex flex-col items-center justify-center cursor-pointer">
                      {importMdFile ? (
                        <div className="flex items-center gap-2 text-emerald-700"><FileText size={20} /><span className="truncate max-w-[200px] text-sm font-medium">{importMdFile.name}</span></div>
                      ) : (
                        <><FileText size={24} className="text-slate-400 mb-2" /><span className="text-sm text-slate-500">마크다운 파일 선택</span></>
                      )}
                   </label>
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-8">
              <button onClick={closeImportModal} className="flex-1 px-4 py-2 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium transition-colors" disabled={isImporting}>취소</button>
              <button onClick={handleImport} disabled={(!importAudioFile && !importMdFile) || isImporting} className={`flex-1 px-4 py-2 text-white rounded-lg font-medium shadow-md transition-all flex items-center justify-center gap-2 ${(!importAudioFile && !importMdFile) || isImporting ? 'bg-slate-300 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 active:scale-95'}`}>
                {isImporting ? <><Loader2 size={18} className="animate-spin" />처리 중...</> : <><Check size={18} />가져오기</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;