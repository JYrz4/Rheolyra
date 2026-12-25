package main

import (
 "bufio"
 "crypto/sha256"
 "encoding/binary"
 "fmt"
 "io"
 "os"
 "os/exec"
 "path/filepath"
 "strings"
 "syscall"
 "time"
 "unsafe"
)

const port = 5184
const url = "http://127.0.0.1:5184/"
var iphlp = syscall.NewLazyDLL("iphlpapi.dll").NewProc("GetExtendedTcpTable")
var shell = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
var dialogs = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")

func wide(s string) *uint16 { v, _ := syscall.UTF16PtrFromString(s); return v }

// Require that the child we launched owns the listening IPv4 loopback socket.
func ownsListener(pid int) bool {
 for i, size := 0, uint32(65536); i < 3 && size <= 4<<20; i++ {
  b := make([]byte, size)
  code, _, _ := iphlp.Call(uintptr(unsafe.Pointer(&b[0])), uintptr(unsafe.Pointer(&size)), 0, 2, 3, 0)
  if code == 122 { continue }
  if code != 0 { return false }
  n := int(binary.LittleEndian.Uint32(b))
  if n > (len(b)-4)/24 { return false }
  for j:=0; j<n; j++ {
   r := b[4+j*24:]
   if binary.LittleEndian.Uint32(r) == 2 && r[4]==127 && r[5]==0 && r[6]==0 && r[7]==1 &&
      binary.BigEndian.Uint16(r[8:]) == port && binary.LittleEndian.Uint32(r[20:]) == uint32(pid) { return true }
  }
  return false
 }
 return false
}

// Each installation dependency is anchored in the launcher at build time.
func checked(path string, expected string) (*os.File, error) {
 h, err := syscall.CreateFile(wide(path), syscall.GENERIC_READ, syscall.FILE_SHARE_READ,
  nil, syscall.OPEN_EXISTING, 0x00200000, 0)
 if err != nil { return nil, err }
 f := os.NewFile(uintptr(h), path)
 var info syscall.ByHandleFileInformation
 e := syscall.GetFileInformationByHandle(h,&info)
 if e != nil || info.FileAttributes & 0x410 != 0 { f.Close(); return nil, fmt.Errorf("archivo inesperado: %s", filepath.Base(path)) }
 sum := sha256.New()
 if _, err = io.Copy(sum, f); err != nil || fmt.Sprintf("%x",sum.Sum(nil)) != expected {
  f.Close(); return nil, fmt.Errorf("el archivo %s no coincide con esta compilación; reinstala la copia de prueba",filepath.Base(path))
 }
 return f,nil
}

func run() error {
 exe, err := os.Executable()
 if err != nil { return err }
 root := filepath.Dir(exe)
 for name, sha := range checks {
  f, err := checked(filepath.Join(root, name), sha)
  if err != nil { return err }
  defer f.Close()
 }
 app, server := filepath.Join(root,"app"), filepath.Join(root,"server")
 cmd := exec.Command(filepath.Join(root,"runtime","node.exe"),"--permission","--allow-fs-read="+app,
  "--allow-fs-read="+server,filepath.Join(server,"ohmnia-portable.mjs"),"5184")
 cmd.Dir=root
 cmd.Env=[]string{"SystemRoot="+os.Getenv("SystemRoot")}
 cmd.Stderr=os.Stderr
 out, err := cmd.StdoutPipe()
 if err != nil { return err }
 in, err := cmd.StdinPipe()
 if err != nil { return err }
 defer in.Close()
 if err=cmd.Start(); err!=nil { return err }
 done:=make(chan error,1)
 ready:=make(chan string,1)
 go func(){
  reader:=bufio.NewReader(out)
  line,_:=reader.ReadString('\n')
  ready<-strings.TrimSpace(line)
  _,_=io.Copy(io.Discard,reader)
  done<-cmd.Wait()
 }()
 stop:=func(){ _=in.Close(); select {case <-done: case <-time.After(3*time.Second): _=cmd.Process.Kill(); <-done} }
 select {
 case line:=<-ready:
  if line != "OHMNIA_READY 5184 "+buildID || !ownsListener(cmd.Process.Pid) {
   stop(); return fmt.Errorf("Rheolyra no pudo abrir el puerto 5184. Cierra la otra copia si está abierta y vuelve a intentarlo")
  }
 case <-time.After(15*time.Second):
  stop(); return fmt.Errorf("Rheolyra no confirmó el arranque")
 }
 fmt.Println("Rheolyra "+appVersion+" (prueba): "+url+"\nMantén esta ventana abierta. Pulsa Intro para cerrar.")
 if len(os.Args)==2 && os.Args[1]=="--smoke" {
  fmt.Println("RHEOLYRA_READY "+buildID)
  select { case <-time.After(12*time.Second): stop(); return nil; case err:=<-done: return err }
 }
 verb, address:=wide("open"),wide(url)
 result,_,_:=shell.Call(0,uintptr(unsafe.Pointer(verb)),uintptr(unsafe.Pointer(address)),0,0,1)
 if result<=32 { stop(); return fmt.Errorf("no se pudo abrir el navegador predeterminado") }
 input:=make(chan struct{})
 go func(){ _,_=bufio.NewReader(os.Stdin).ReadString('\n'); close(input) }()
 select { case err=<-done: return err; case <-input: stop(); return nil }
}

func main(){
 if err:=run(); err!=nil {
  fmt.Fprintln(os.Stderr, err)
  if len(os.Args)!=2 || os.Args[1]!="--smoke" { msg,title:=wide(err.Error()),wide("Rheolyra | Prueba"); dialogs.Call(0,uintptr(unsafe.Pointer(msg)),uintptr(unsafe.Pointer(title)),0x10) }
  os.Exit(1)
 }
}
