import fs from 'node:fs/promises';
import { Presentation, PresentationFile } from '@oai/artifact-tool';

const p = Presentation.create({slideSize:{width:1280,height:720}});
const C={navy:'#10283F',ink:'#17334A',muted:'#506578',paper:'#F5F3EE',white:'#FFFFFF',teal:'#007E79',mint:'#9BE1CE',orange:'#B54B2C',line:'#D6DDD9',light:'#E6EFEA'};
let serial=0;
function box(s,x,y,w,h,fill){return s.shapes.add({name:'shape'+(++serial),geometry:'rect',position:{left:x,top:y,width:w,height:h},fill,line:{style:'solid',fill:'none',width:0}})}
function txt(s,t,x,y,w,h,size=22,color=C.ink,bold=false){const q=s.shapes.add({name:'text'+(++serial),geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{style:'solid',fill:'none',width:0}});q.text=t;q.text.style={typeface:'Arial',fontSize:size+'pt',color,bold,verticalAlignment:'top',insets:0,autoFit:'none',wrap:'square'};return q}
function slide(title,section,source){let s=p.slides.add();s.background.fill=C.paper;box(s,64,46,36,4,C.teal);txt(s,section.toUpperCase(),110,36,1000,25,11,C.teal,true);txt(s,title,64,82,1150,65,32,C.navy,true);box(s,64,650,1152,1,C.line);txt(s,source,64,662,1085,40,10,C.muted);txt(s,String(p.slides.items.length).padStart(2,'0'),1165,658,50,35,12,C.teal,true);return s}
function notes(s,cues,src){s.speakerNotes.text='Gợi ý trình bày\n'+cues+'\n\nNguồn\n'+src}
function pair(s,x,y,w,k,v,detail){txt(s,k,x,y,w,27,14,C.teal,true);txt(s,v,x,y+34,w,60,32,C.navy,true);txt(s,detail,x,y+99,w,70,17,C.muted)}
function row(s,y,num,head,body){txt(s,num,65,y,60,45,22,C.teal,true);txt(s,head,130,y,290,50,20,C.navy,true);txt(s,body,430,y,765,62,18,C.muted);box(s,130,y+69,1060,1,C.line)}
function band(s,y,text){box(s,64,y,1152,53,C.light);txt(s,text,80,y+12,1120,35,16,C.ink,true)}

// 01
{
const s=p.slides.add();s.background.fill=C.navy;
box(s,65,92,52,5,C.mint);txt(s,'TUẦN 15  /  BẢO VỆ DỰ ÁN',65,115,640,32,14,C.mint,true);
txt(s,'Shopee Review\nAnalyzer',64,192,730,175,48,C.white,true);
txt(s,'Phân tích đánh giá sản phẩm bằng API và AI',66,399,700,80,23,'#D9E8E6');
txt(s,'Kiến trúc SOA  ·  Kiểm thử  ·  Giám sát',66,579,710,50,17,C.mint);
for(let i=0;i<4;i++){box(s,835+i*12,174+i*87,310,62,i===3?C.teal:'#21465B');box(s,835+i*12,174+i*87,6,62,C.mint);box(s,858+i*12,190+i*87,190-i*17,5,'#8AB9B4');box(s,858+i*12,207+i*87,132-i*10,4,'#638A91')}
notes(s,'Giới thiệu bài toán và mục tiêu chứng minh chất lượng API trong tuần 15. Điền tên nhóm và thành viên nếu cần.','SOA-report-T15.pdf; README.md');
}
// 02
{
const s=slide('Bài toán và phạm vi sản phẩm','01 / Tổng quan','Nguồn: docs/week12-project-brief.md · README.md');
txt(s,'Người mua cần hiểu hàng trăm đánh giá trước khi chọn sản phẩm.',65,166,560,125,28,C.navy,true);
txt(s,'Extension thu thập đánh giá trên Shopee. Hệ thống lưu trữ, phân tích và hỗ trợ hỏi đáp theo dữ liệu đã thu thập.',65,316,545,160,20,C.muted);
box(s,650,166,2,420,C.line);
txt(s,'Phạm vi đã triển khai',690,170,480,40,20,C.teal,true);
for(const [i,t] of ['Thu thập và truy vấn review theo sản phẩm','Phân tích cảm xúc, khía cạnh và dấu hiệu đáng ngờ','Hỏi đáp dựa trên các review dẫn chứng','API có tài liệu cho ứng dụng tích hợp'].entries()){txt(s,String(i+1).padStart(2,'0'),692,233+i*83,48,35,16,C.teal,true);txt(s,t,744,228+i*83,450,65,18,C.ink)}
notes(s,'Nêu nhu cầu đọc nhanh đánh giá và đối tượng sử dụng. Điểm nghi ngờ do mô hình dự đoán, không phải kết luận đánh giá giả.','docs/week12-project-brief.md; README.md');
}
// 03
{
const s=slide('Kiến trúc xử lý bất đồng bộ','02 / Kiến trúc','Nguồn: README.md · docker-compose.yml · docs/week15-report.md');
const nodes=[['Chrome','Extension / Collector'],['Backend','NestJS REST API'],['Redis','BullMQ queue'],['Worker','Xử lý job'],['AI Service','NLP / Ollama']];
for(let i=0;i<nodes.length;i++){let x=65+i*231;box(s,x,197,205,112,i===1?C.teal:C.navy);txt(s,nodes[i][0],x+13,213,185,38,21,C.white,true);txt(s,nodes[i][1],x+13,259,185,40,14,'#DAEAE7');if(i<4)txt(s,'›',x+207,224,24,45,24,C.teal,true)}
box(s,295,339,2,51,C.teal);box(s,295,390,285,2,C.teal);
box(s,400,412,340,91,C.light);txt(s,'PostgreSQL',420,424,300,33,20,C.navy,true);txt(s,'Lưu review và kết quả phân tích',420,460,310,34,15,C.muted);
txt(s,'Prometheus thu metric từ API và AI Service. Grafana hiển thị dashboard.',65,557,1140,54,18,C.muted);
notes(s,'API nhận yêu cầu và trả trạng thái job. Worker lấy job từ Redis rồi gọi AI Service. Sơ đồ giản lược đường truy cập dữ liệu và kết nối Ollama trên host.','README.md; docker-compose.yml; observability/prometheus.yml');
}
// 04
{
const s=slide('Luồng demo từ review đến kết quả','03 / Luồng nghiệp vụ','Nguồn: docs/developer-guide.md · docs/api-lifecycle.md');
row(s,165,'01','Thu thập','Extension gửi các review theo lô vào API ingest.');
row(s,250,'02','Truy vấn','API trả danh sách review theo sản phẩm, có phân trang.');
row(s,335,'03','Tạo phân tích','API nhận yêu cầu và trả mã job để theo dõi.');
row(s,420,'04','Xem kết quả','Client theo dõi trạng thái, sau đó hiển thị kết quả và dẫn chứng.');
band(s,560,'Demo nên dùng một sản phẩm đã có kết quả để giảm thời gian chờ.');
notes(s,'Mở extension và một sản phẩm mẫu. Nếu job đang chạy, chuyển sang kết quả đã hoàn tất. Trình bày rõ đây là dữ liệu mẫu khi dùng bản lưu sẵn.','docs/developer-guide.md; docs/week12-project-brief.md');
}
// 05
{
const s=slide('Chiến lược kiểm thử theo tầng','04 / Kiểm thử','Nguồn: docs/week15-report.md §2 · tests/run-coverage.ps1');
row(s,165,'01','Unit','Kiểm tra logic chuẩn hóa, xử lý dữ liệu và các thành phần AI bằng dữ liệu kiểm thử.');
row(s,250,'02','Integration','Kiểm tra phối hợp giữa các thành phần và luồng API với môi trường kiểm thử.');
row(s,335,'03','System / E2E','Chạy luồng nghiệp vụ với PostgreSQL và Redis trong môi trường Docker.');
row(s,420,'04','Performance','Dùng k6 và Locust để đo độ trễ, thông lượng và tỷ lệ lỗi dưới tải.');
band(s,560,'Độ phủ hỗ trợ tìm nhánh chưa kiểm thử. Kết quả pass cần đi cùng bằng chứng thực thi.');
notes(s,'Phân biệt test cô lập với luồng chạy thật. Phần rà soát bảo mật cần thành viên phụ trách trình bày bằng bằng chứng riêng.','docs/week15-report.md §2–3; tests/run-coverage.ps1; tests/performance/README.md');
}
// 06
{
const s=slide('Coverage theo báo cáo tuần 15','05 / Kết quả kiểm thử','Nguồn: docs/week15-report.md §2 · Số liệu đã ghi trong tài liệu');
pair(s,65,182,350,'BACKEND','96,80%','Line coverage, 82,02% branch và 100% function.');
pair(s,465,182,345,'AI SERVICE','79%','Coverage line và branch theo báo cáo.');
pair(s,865,182,340,'EXTENSION','4/4','Unit test pass theo báo cáo.');
box(s,65,398,1100,2,C.line);txt(s,'Phần cần lưu ý',65,427,280,40,19,C.teal,true);
txt(s,'Báo cáo ghi nhận nhánh phân tích còn thiếu coverage và giao diện extension chủ yếu kiểm tra thủ công.',350,420,830,95,20,C.ink);
band(s,560,'Các số này chưa được chạy lại trên commit hiện tại trong lần soạn slide.');
notes(s,'Nêu phạm vi đo và thời điểm của báo cáo. Nếu có kết quả CI mới, cập nhật số lượng test và coverage từ lần chạy đó.','docs/week15-report.md §2.2–2.3');
}
// 07
{
const s=slide('Thiết kế bài đo tải Locust','06 / Performance','Nguồn: tests/performance/locustfile.py · Cấu hình chạy do nhóm cung cấp');
pair(s,65,180,340,'MỤC TIÊU','500 users','Tăng tải theo bậc, mỗi bậc 50 users.');
pair(s,465,180,340,'MỖI BẬC','120 giây','Tốc độ thêm tối đa 5 users mỗi giây.');
pair(s,865,180,340,'PHÂN TÍCH','5 users','Mỗi job yêu cầu 50 review.');
box(s,65,389,1100,2,C.line);
txt(s,'Workload',65,420,210,40,20,C.teal,true);txt(s,'Truy vấn danh sách, ingest, tạo job và polling trạng thái. Tài khoản và dữ liệu mẫu được chuẩn bị trước.',280,417,905,100,19,C.ink);
band(s,560,'Script có thể dừng sớm nếu tỷ lệ lỗi trên 5% hoặc p95 trên 2.000 ms kéo dài 30 giây.');
notes(s,'500 là trần cấu hình. Locust phân bổ tổng users theo shape, với nhóm phân tích cố định 5. Môi trường host 127.0.0.1:8000. Không khẳng định đã đạt trần.','tests/performance/locustfile.py; lệnh chạy người dùng cung cấp');
}
// 08
{
const s=slide('Locust ghi nhận tối đa 250 users','07 / Kết quả tải','Nguồn: tests/performance/results/step500_stats.csv, step500_stats_history.csv, step500_failures.csv');
pair(s,65,166,350,'TẢI CAO NHẤT','250 / 500','Khoảng 9 phút 25 giây trong lịch sử ghi nhận.');
pair(s,465,166,350,'THÔNG LƯỢNG','54,58 req/s','30.927 request, trong đó 515 lỗi.');
pair(s,865,166,340,'ĐỘ TRỄ','p95 900 ms','p50 41 ms, p99 5.000 ms.');
box(s,65,363,1100,2,C.line);
txt(s,'Phân bố lỗi',65,392,260,35,19,C.teal,true);
txt(s,'266 HTTP 429  ·  249 kết nối bị đóng',350,388,810,42,21,C.navy,true);
txt(s,'Tỷ lệ lỗi 1,67%. Ingest có 297/3.758 request lỗi (7,9%).',350,439,840,54,18,C.muted);
band(s,560,'Chưa có bằng chứng đạt 500 users. Cần xác nhận nguyên nhân kết thúc bài chạy.');
notes(s,'Các phân vị và throughput là số tổng hợp trong CSV. 515/30.927 = 1,665%. Lịch sử ghi tối đa 250 users. Không suy ra tải ổn định ở 250 hoặc nguyên nhân dừng từ CSV. Mục tiêu p95 dưới 200 ms trong báo cáo cũ cần xét cùng workload.','tests/performance/results/step500_stats.csv; step500_stats_history.csv; step500_failures.csv');
}
// 09
{
const s=slide('Giám sát bằng Prometheus và Grafana','08 / Observability','Nguồn: observability/PERFORMANCE.md · observability/prometheus.yml');
row(s,165,'01','Traffic','Số request theo dịch vụ và cửa sổ 5 phút.');
row(s,250,'02','Errors','Tỷ lệ HTTP 5xx và nhóm lỗi ứng dụng.');
row(s,335,'03','Latency','p50, p95, p99 ước lượng từ histogram. Apdex dùng T = 500 ms.');
row(s,420,'04','Tài nguyên','CPU theo số lõi, RAM RSS và độ trễ event loop của Node.');
band(s,560,'Dashboard: Shopee · Performance. Tỷ lệ bão hòa cần thêm giới hạn tài nguyên.');
notes(s,'Prometheus scrape API và AI Service mỗi 15 giây. Giải thích biểu đồ theo cửa sổ 5 phút. Chưa có số liệu dashboard thực đo được cung cấp cho lần soạn này.','observability/PERFORMANCE.md; observability/PERFORMANCE-QUERIES.md; observability/prometheus.yml');
}
// 10
{
const s=slide('Benchmark AI cho thấy batch lớn tốn thời gian','09 / Chất lượng AI','Nguồn: reports/ai-benchmark.md · 5 lượt đo mỗi kích thước sau làm nóng');
txt(s,'Thời gian trung vị mỗi request',65,161,600,35,18,C.teal,true);
const vals=[['1 review',0.076],['8 review',0.796],['32 review',4.114],['128 review',16.495]];
for(let i=0;i<vals.length;i++){let y=214+i*78;txt(s,vals[i][0],65,y,135,35,16,C.ink);box(s,205,y+3,Math.max(3,590*vals[i][1]/16.495),25,C.teal);txt(s,vals[i][1].toFixed(3)+' s',815,y,120,35,16,C.navy,true)}
box(s,947,165,2,380,C.line);txt(s,'Cảm xúc',970,178,220,40,18,C.teal,true);txt(s,'69,0%',970,225,225,55,27,C.navy,true);txt(s,'Accuracy trên 300 mẫu; macro-F1 0,681.',970,292,230,125,17,C.muted);
band(s,560,'Đây là phép đo tuần tự trên CPU, chưa phản ánh tải AI đồng thời.');
notes(s,'Các cột dùng cùng thang giây. P95 chỉ dựa trên 5 lượt mỗi kích thước nên có độ bất định lớn. Chất lượng mô hình phụ thuộc tập đánh giá.','reports/ai-benchmark.md; reports/ai-benchmark-results.json');
}
// 11
{
const s=slide('Vòng đời API và trải nghiệm tích hợp','10 / API Product','Nguồn: docs/api-lifecycle.md · docs/developer-guide.md · docs/openapi.yaml');
row(s,165,'01','Phiên bản','API dùng đường dẫn /api/v1. Thay đổi phá vỡ tương thích cần kế hoạch phiên bản mới.');
row(s,250,'02','Migration','Tài liệu mô tả kịch bản v1 sang v2, thời gian chuyển đổi và thông báo cho consumer.');
row(s,335,'03','Vận hành','Kế hoạch release, theo dõi và bảo trì có trong tài liệu vòng đời.');
row(s,420,'04','Tích hợp','OpenAPI, quickstart và ví dụ workflow giúp developer bắt đầu sử dụng.');
band(s,560,'Kịch bản v2 là phương án thiết kế trong tài liệu. Cần xác nhận trước khi công bố đã phát hành.');
notes(s,'Giải thích thay đổi thêm trường tùy chọn và thay đổi cấu trúc phản hồi. Mở quickstart hoặc Swagger nếu demo trực tiếp.','docs/api-lifecycle.md; docs/developer-guide.md; docs/openapi.yaml');
}
// 12
{
const s=slide('Kết luận và nội dung cần xác nhận','11 / Tổng kết','Nguồn: docs/week15-report.md · tests/performance/results/step500_stats.csv');
txt(s,'Đã có',65,170,500,40,20,C.teal,true);
txt(s,'Luồng phân tích và tài liệu API\nBáo cáo kiểm thử, coverage và benchmark\nCấu hình dashboard và metric',65,226,550,180,20,C.ink);
box(s,630,165,2,365,C.line);
txt(s,'Trước khi nộp',670,170,515,40,20,C.teal,true);
txt(s,'Xác nhận kết quả chạy mới và release/tag\nBổ sung bằng chứng rà soát bảo mật từ thành viên phụ trách\nĐiền đóng góp từng thành viên',670,226,525,235,19,C.ink);
band(s,560,'Trình tự bảo vệ đề xuất  Demo nghiệp vụ, bằng chứng kiểm thử, giới hạn và hướng phát triển.');
notes(s,'Phân công từng thành viên trình bày phần phụ trách. Bổ sung tên, đóng góp, liên kết PR/commit và kết quả rà soát do nhóm cung cấp trước khi nộp.','docs/week15-report.md §7; SOA-report-T15.pdf');
}

const dir='.presentation-build'; await fs.mkdir(dir,{recursive:true});
const file=await PresentationFile.exportPptx(p);await file.save(dir+'/candidate.pptx');
for(let i=0;i<p.slides.items.length;i++){try{const b=await p.export({slide:p.slides.items[i],format:'png',scale:0.75});await fs.writeFile(dir+'/slide-'+String(i+1).padStart(2,'0')+'.png',new Uint8Array(await b.arrayBuffer()))}catch(e){console.error('Render',i+1,String(e))}}
